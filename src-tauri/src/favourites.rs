//! The account's favourites: one ordered list of `kind:id` entries in the user's OpenTodo
//! preferences, the same in every app. No REST route changes it, so a change goes through
//! `POST /api/v1/sync`, as a device that only writes. Nothing else is written that way.

use chrono::Utc;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::{
    account, desktop, opentodo_api,
    views::{self, View},
    AppState,
};

const MAX_ENTRIES: usize = 500;
/// The second one carries the server's time, for a computer whose clock is off.
const ATTEMPTS: usize = 2;

/// The whole list is read and written back, so two changes at once would lose one.
static WRITING: Mutex<()> = Mutex::const_new(());

struct Current {
    /// Every entry of the account, also the kinds Buddy does not show.
    stored: Vec<String>,
    views: Vec<View>,
}

impl Current {
    fn view(&self, entry: &str) -> Option<&View> {
        let id = entry.strip_prefix("view:")?;
        self.views.iter().find(|view| view.id == id)
    }

    /// Whether OpenTodo shows an entry: a saved view says so itself.
    fn has(&self, entry: &str) -> bool {
        if entry.starts_with("view:") {
            self.view(entry).is_some_and(View::is_pinned)
        } else {
            self.stored.iter().any(|other| other == entry)
        }
    }

    /// What to write so that every entry is a favourite, or none is: the list, and the
    /// flag of each saved view, as the web app does.
    fn writes(&self, entries: &[String], on: bool) -> Vec<(&'static str, String, Value)> {
        let mut list = self.stored.clone();
        if on {
            for entry in entries {
                if !list.contains(entry) {
                    list.push(entry.clone());
                }
            }
        } else {
            list.retain(|entry| !entries.contains(entry));
        }
        let mut writes = Vec::new();
        if list != self.stored {
            writes.push(("user_prefs", "me".to_owned(), list.join(",").into()));
        }
        for view in entries.iter().filter_map(|entry| self.view(entry)) {
            if view.is_pinned() != on {
                writes.push(("view", view.id.clone(), on.into()));
            }
        }
        writes
    }
}

fn field(entity: &str) -> &'static str {
    if entity == "view" {
        "pinned"
    } else {
        "favourites"
    }
}

/// Whether a sync request carries favourites and nothing else, so no text of the user's.
pub fn only_favourites(ops: Option<&Value>) -> bool {
    ops.and_then(Value::as_array).is_some_and(|ops| {
        ops.iter().all(|op| {
            matches!(
                (op["entity"].as_str(), op["field"].as_str()),
                (Some("user_prefs"), Some("favourites")) | (Some("view"), Some("pinned"))
            )
        })
    })
}

fn checked(entry: &str) -> Result<(), String> {
    entry
        .split_once(':')
        .filter(|(kind, id)| {
            matches!(*kind, "project" | "label" | "view") && opentodo_api::valid_path_id(id)
        })
        .map(|_| ())
        .ok_or_else(|| "This item cannot be a favourite.".into())
}

async fn read(origin: &str, token: &str, with_views: bool) -> Result<Current, String> {
    let me = opentodo_api::me(origin, token).await?;
    let stored = me["favourites"]
        .as_array()
        .ok_or("OpenTodo does not share its favourites with this token. It needs OpenTodo 1.33 or newer.")?
        .iter()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect();
    let views = if with_views {
        views::parse(&opentodo_api::list_views(origin, token).await?)
    } else {
        Vec::new()
    };
    Ok(Current { stored, views })
}

/// Adds entries to the account's favourites or removes them, and reads them again to see
/// that the change was kept: the server drops one that is older than what it has.
async fn change(
    origin: &str,
    token: &str,
    device: &str,
    entries: &[String],
    on: bool,
) -> Result<(), String> {
    let with_views = entries.iter().any(|entry| entry.starts_with("view:"));
    let mut current = read(origin, token, with_views).await?;
    if on
        && entries
            .iter()
            .any(|entry| entry.starts_with("view:") && current.view(entry).is_none())
    {
        return Err("This view is no longer available. Refresh the Planner.".into());
    }
    let mut at = Utc::now().timestamp_millis();
    for _ in 0..ATTEMPTS {
        let ops: Vec<Value> = current
            .writes(entries, on)
            .into_iter()
            .map(|(entity, id, value)| {
                json!({
                    "id": Uuid::new_v4().to_string(),
                    "entity": entity,
                    "entityId": id,
                    "field": field(entity),
                    "value": value,
                    "ts": at,
                    "device": device,
                })
            })
            .collect();
        if ops.is_empty() {
            return Ok(());
        }
        let answer = opentodo_api::push(origin, token, device, &ops).await?;
        let refused = answer["rejected"].as_array().is_some_and(|rejected| {
            rejected
                .iter()
                .any(|rejection| rejection["reason"] != "clock_skew")
        });
        if refused {
            return Err("OpenTodo did not accept the change.".into());
        }
        current = read(origin, token, with_views).await?;
        if entries.iter().all(|entry| current.has(entry) == on) {
            return Ok(());
        }
        at = answer["serverTime"].as_i64().unwrap_or(at);
    }
    Err("OpenTodo kept a newer change. Try again in a few minutes.".into())
}

#[tauri::command]
pub async fn set_favourites(
    app: AppHandle,
    window: WebviewWindow,
    entries: Vec<String>,
    on: bool,
    device: Uuid,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    if entries.is_empty() || entries.len() > MAX_ENTRIES {
        return Err("Choose what to change.".into());
    }
    entries.iter().try_for_each(|entry| checked(entry))?;
    let _one_at_a_time = WRITING.lock().await;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let device = format!("buddy:{device}");
    change(&account.server_origin, &token, &device, &entries, on).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn current() -> Current {
        Current {
            stored: ["label:call", "note:n", "list:waiting", "view:named"]
                .map(str::to_owned)
                .to_vec(),
            views: views::parse(&json!({ "views": [
                { "id": "named", "name": "Named", "pinned": true },
                { "id": "flagged", "name": "Flagged", "pinned": true },
                { "id": "off", "name": "Off", "pinned": false },
            ] })),
        }
    }

    fn writes(entries: &[&str], on: bool) -> Vec<(&'static str, String, Value)> {
        let entries: Vec<String> = entries.iter().map(|entry| (*entry).to_owned()).collect();
        current().writes(&entries, on)
    }

    fn list(value: &str) -> (&'static str, String, Value) {
        ("user_prefs", "me".into(), value.into())
    }

    #[test]
    fn a_change_keeps_the_order_and_the_entries_buddy_does_not_show() {
        assert_eq!(
            writes(&["project:work", "label:call"], true),
            [list(
                "label:call,note:n,list:waiting,view:named,project:work"
            )]
        );
        assert_eq!(
            writes(&["label:call"], false),
            [list("note:n,list:waiting,view:named")]
        );
    }

    #[test]
    fn a_saved_view_changes_its_own_flag_too() {
        assert_eq!(
            writes(&["view:off"], true),
            [
                list("label:call,note:n,list:waiting,view:named,view:off"),
                ("view", "off".into(), true.into())
            ]
        );
        // Pinned before OpenTodo kept a list: only the flag names it.
        assert_eq!(
            writes(&["view:flagged"], false),
            [("view", "flagged".into(), false.into())]
        );
    }

    #[test]
    fn nothing_is_written_for_what_is_so_already() {
        assert!(writes(&["label:call", "view:named"], true).is_empty());
        assert!(writes(&["project:work", "view:off"], false).is_empty());
        let now = current();
        assert!(now.has("label:call") && now.has("view:flagged"));
        assert!(!now.has("view:off") && !now.has("view:gone") && !now.has("project:work"));
    }

    #[test]
    fn only_lists_buddy_shows_can_be_changed() {
        assert!(checked("project:p1").is_ok() && checked("view:v1").is_ok());
        for entry in [
            "note:n1",
            "list:waiting",
            "project",
            "project:",
            "label:a,b",
        ] {
            assert!(checked(entry).is_err(), "{entry}");
        }
    }

    #[test]
    fn a_sync_request_with_anything_else_is_not_one_of_favourites() {
        let pin = json!({ "entity": "view", "field": "pinned", "value": true });
        let list = json!({ "entity": "user_prefs", "field": "favourites", "value": "" });
        let title = json!({ "entity": "task", "field": "title", "value": "Dentist" });
        let name = json!({ "entity": "view", "field": "name", "value": "Work" });
        assert!(only_favourites(Some(&json!([pin, list]))));
        assert!(!only_favourites(Some(&json!([pin, title]))));
        assert!(!only_favourites(Some(&json!([name]))));
        assert!(!only_favourites(None));
    }
}
