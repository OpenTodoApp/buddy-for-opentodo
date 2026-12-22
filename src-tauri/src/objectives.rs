//! Objectives: a few short lines for a quarter or an ISO week, five open ones at most.
//! Read on demand and held here only as ids, so that nothing else can be changed from
//! the Planner. The server keeps them and refuses a sixth open one.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, desktop, manage::Write, opentodo_api, AppState};

/// The longest title OpenTodo takes.
const MAX_TITLE_CHARS: usize = 140;
/// This, the next, and the previous week, and this and the previous quarter, with room.
const MAX_PERIODS: usize = 8;
const MAX_ITEMS: usize = 200;

/// The account and the ids that may be changed: those last listed, and those dropped
/// since, which Undo brings back.
#[derive(Default)]
struct Known {
    account: String,
    listed: Vec<String>,
    dropped: Vec<String>,
}

static KNOWN: Mutex<Option<Known>> = Mutex::new(None);

pub fn forget() {
    if let Ok(mut known) = KNOWN.lock() {
        *known = None;
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Objective {
    id: String,
    title: String,
    period: String,
    position: f64,
    /// Unix milliseconds; 0 while it is open.
    done_at: i64,
    created_at: i64,
}

#[derive(Debug, Serialize)]
pub struct Objectives {
    /// False on a server from before objectives.
    supported: bool,
    items: Vec<Objective>,
}

/// One change, as the window asks for it.
#[derive(Debug, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    Add {
        title: String,
        period: String,
    },
    Rename {
        id: String,
        title: String,
    },
    /// When it was finished, in Unix milliseconds; 0 opens it again.
    Finish {
        id: String,
        done_at: i64,
    },
    Place {
        id: String,
        position: f64,
    },
    /// To another period, at the given place of it.
    Carry {
        id: String,
        period: String,
        position: f64,
    },
    Drop {
        id: String,
    },
    /// Brings back what was dropped.
    Restore {
        id: String,
    },
}

/// A quarter `YYYY-Qn` or an ISO week `YYYY-Www`.
fn valid_period(period: &str) -> bool {
    let Some((year, part)) = period.split_once('-') else {
        return false;
    };
    let digits = |text: &str| text.bytes().all(|byte| byte.is_ascii_digit());
    if year.len() != 4 || !digits(year) || !part.is_ascii() || part.len() < 2 {
        return false;
    }
    let (kind, number) = part.split_at(1);
    if !digits(number) {
        return false;
    }
    match (kind, number.len()) {
        ("Q", 1) => matches!(number.parse(), Ok(1..=4)),
        ("W", 2) => matches!(number.parse(), Ok(1..=53)),
        _ => false,
    }
}

fn period_of(period: &str) -> Result<&str, String> {
    if valid_period(period) {
        Ok(period)
    } else {
        Err("This period is not valid.".into())
    }
}

fn title_of(title: &str) -> Result<String, String> {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        return Err("Write the objective first.".into());
    }
    if title.chars().count() > MAX_TITLE_CHARS {
        return Err(format!(
            "An objective holds at most {MAX_TITLE_CHARS} characters."
        ));
    }
    Ok(title)
}

fn position_of(position: f64) -> Result<f64, String> {
    if position.is_finite() {
        Ok(position)
    } else {
        Err("This place is not valid.".into())
    }
}

impl Change {
    /// The objective that is changed; none for a new one.
    fn id(&self) -> Option<&str> {
        match self {
            Change::Add { .. } => None,
            Change::Rename { id, .. }
            | Change::Finish { id, .. }
            | Change::Place { id, .. }
            | Change::Carry { id, .. }
            | Change::Drop { id }
            | Change::Restore { id } => Some(id),
        }
    }

    /// What is written; none for dropping, which is a DELETE.
    fn write(&self) -> Result<Option<Write>, String> {
        let body = match self {
            Change::Add { title, period } => {
                json!({ "title": title_of(title)?, "period": period_of(period)? })
            }
            Change::Rename { title, .. } => json!({ "title": title_of(title)? }),
            Change::Finish { done_at, .. } if *done_at < 0 => {
                return Err("This date is not valid.".into())
            }
            Change::Finish { done_at, .. } => json!({ "done_at": done_at }),
            Change::Place { position, .. } => json!({ "position": position_of(*position)? }),
            Change::Carry {
                period, position, ..
            } => json!({ "period": period_of(period)?, "position": position_of(*position)? }),
            Change::Restore { .. } => json!({ "deleted_at": null }),
            Change::Drop { .. } => return Ok(None),
        };
        Ok(Some(Write {
            create: self.id().is_none(),
            path: self
                .id()
                .map_or_else(|| "/objectives".into(), |id| format!("/objectives/{id}")),
            body,
        }))
    }
}

fn list(response: &Value, periods: &[String]) -> Vec<Objective> {
    let number = |raw: &Value, key: &str| {
        raw.get(key)
            .and_then(|value| value.as_i64().or_else(|| value.as_f64().map(|n| n as i64)))
            .unwrap_or_default()
    };
    response
        .get("objectives")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|raw| raw.get("deleted_at").is_none_or(Value::is_null))
        .filter_map(|raw| {
            let text = |key: &str| raw.get(key).and_then(Value::as_str);
            let id = text("id").filter(|id| opentodo_api::valid_path_id(id))?;
            let period = text("period").filter(|period| periods.iter().any(|p| p == period))?;
            Some(Objective {
                id: id.to_owned(),
                title: text("title")
                    .map(str::trim)
                    .filter(|title| !title.is_empty())
                    .unwrap_or("Untitled")
                    .chars()
                    .take(MAX_TITLE_CHARS)
                    .collect(),
                period: period.to_owned(),
                position: raw
                    .get("position")
                    .and_then(Value::as_f64)
                    .unwrap_or_default(),
                done_at: number(raw, "done_at").max(0),
                created_at: number(raw, "created_at"),
            })
        })
        .take(MAX_ITEMS)
        .collect()
}

/// Remembers what was just listed. What was dropped stays for Undo.
fn remember(account: String, listed: Vec<String>) {
    if let Ok(mut known) = KNOWN.lock() {
        let dropped = known
            .take()
            .filter(|before| before.account == account)
            .map(|before| before.dropped)
            .unwrap_or_default();
        *known = Some(Known {
            account,
            listed,
            dropped,
        });
    }
}

fn is_known(account: &str, change: &Change) -> bool {
    let Some(id) = change.id() else { return true };
    KNOWN.lock().is_ok_and(|known| {
        known.as_ref().is_some_and(|known| {
            let ids = if matches!(change, Change::Restore { .. }) {
                &known.dropped
            } else {
                &known.listed
            };
            known.account == account && ids.iter().any(|item| item == id)
        })
    })
}

/// Keeps the ids in step with a change that was written.
fn note_written(account: &str, change: &Change, id: &str) {
    let Ok(mut known) = KNOWN.lock() else { return };
    let Some(known) = known.as_mut().filter(|known| known.account == account) else {
        return;
    };
    match change {
        Change::Drop { .. } => {
            known.listed.retain(|item| item != id);
            known.dropped.push(id.to_owned());
        }
        Change::Add { .. } | Change::Restore { .. } => {
            known.dropped.retain(|item| item != id);
            known.listed.push(id.to_owned());
        }
        _ => {}
    }
}

/// The server's answers, in words that say what to do.
fn explained(error: String) -> String {
    let error = error.trim_end_matches('.');
    if error.ends_with("(HTTP 409)") {
        "Five is plenty. Finish or drop one first.".into()
    } else if opentodo_api::not_found(error) {
        "This objective is no longer there. Refresh the Planner.".into()
    } else {
        format!("{error}.")
    }
}

/// The objectives of the given periods.
#[tauri::command]
pub async fn list_objectives(
    app: AppHandle,
    window: WebviewWindow,
    periods: Vec<String>,
) -> Result<Objectives, String> {
    desktop::require_task_window(&window)?;
    if periods.len() > MAX_PERIODS {
        return Err("Too many periods.".into());
    }
    for period in &periods {
        period_of(period)?;
    }
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let response = match opentodo_api::list_objectives(&account.server_origin, &token).await {
        Ok(response) => response,
        Err(error) if opentodo_api::not_found(&error) => {
            return Ok(Objectives {
                supported: false,
                items: Vec::new(),
            })
        }
        Err(error) => return Err(error),
    };
    let items = list(&response, &periods);
    remember(
        account.key(),
        items.iter().map(|item| item.id.clone()).collect(),
    );
    Ok(Objectives {
        supported: true,
        items,
    })
}

/// Writes one change and returns the id of the objective.
#[tauri::command]
pub async fn change_objective(
    app: AppHandle,
    window: WebviewWindow,
    change: Change,
    request_key: String,
) -> Result<String, String> {
    desktop::require_task_window(&window)?;
    if !opentodo_api::valid_path_id(&request_key) {
        return Err("The identifier is invalid.".into());
    }
    let account = app.state::<AppState>().require_active_account()?;
    if !is_known(&account.key(), &change) {
        return Err("This objective is no longer listed. Refresh the Planner.".into());
    }
    let write = change.write()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let origin = &account.server_origin;
    let id = match (write, change.id()) {
        (Some(write), _) => opentodo_api::write_list(origin, &token, &write, &request_key).await,
        (None, Some(id)) => opentodo_api::delete_list_item(origin, &token, "objectives", id)
            .await
            .map(|()| id.to_owned()),
        (None, None) => Err("Nothing to change.".into()),
    }
    .map_err(explained)?;
    note_written(&account.key(), &change, &id);
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(value: Value) -> Change {
        serde_json::from_value(value).expect("a change")
    }

    #[test]
    fn takes_quarters_and_iso_weeks_only() {
        for good in ["2026-Q1", "2026-Q4", "2026-W01", "2026-W53"] {
            assert!(valid_period(good), "{good}");
        }
        for bad in [
            "2026-Q0", "2026-Q5", "2026-W1", "2026-W00", "2026-W54", "2026-12", "26-Q1", "2026",
            "2026-Q+1", "2026-W+1", "2026-é1", "",
        ] {
            assert!(!valid_period(bad), "{bad}");
        }
    }

    #[test]
    fn lists_live_objectives_of_the_periods_asked_for() {
        let response = json!({ "objectives": [
            { "id": "a", "title": " Ship it ", "period": "2026-W52", "position": 1024.5, "done_at": 0, "created_at": 5, "deleted_at": null },
            { "id": "b", "title": "", "period": "2026-Q4", "position": 1, "done_at": 99, "created_at": 6 },
            { "id": "c", "title": "Gone", "period": "2026-Q4", "deleted_at": 7 },
            { "id": "d", "title": "Old", "period": "2026-Q1" },
            { "id": "../e", "title": "Bad id", "period": "2026-Q4" },
        ]});
        let items = list(&response, &["2026-W52".into(), "2026-Q4".into()]);
        assert_eq!(items.len(), 2);
        assert_eq!(
            (items[0].title.as_str(), items[0].position),
            ("Ship it", 1024.5)
        );
        assert_eq!(
            (items[1].title.as_str(), items[1].done_at),
            ("Untitled", 99)
        );
        assert!(list(&Value::Null, &["2026-Q4".into()]).is_empty());
    }

    #[test]
    fn writes_only_the_field_that_changes() {
        let write = |value| change(value).write().unwrap().unwrap();
        let added =
            write(json!({ "action": "add", "title": " Ship \n it ", "period": "2026-W52" }));
        assert!(added.create);
        assert_eq!(added.path, "/objectives");
        assert_eq!(
            added.body,
            json!({ "title": "Ship it", "period": "2026-W52" })
        );
        let done = write(json!({ "action": "finish", "id": "a", "doneAt": 12 }));
        assert!(!done.create);
        assert_eq!(
            (done.path.as_str(), done.body),
            ("/objectives/a", json!({ "done_at": 12 }))
        );
        let carried = write(
            json!({ "action": "carry", "id": "a", "period": "2026-W53", "position": 2048.0 }),
        );
        assert_eq!(
            carried.body,
            json!({ "period": "2026-W53", "position": 2048.0 })
        );
        assert_eq!(
            write(json!({ "action": "restore", "id": "a" })).body,
            json!({ "deleted_at": null })
        );
        assert!(change(json!({ "action": "drop", "id": "a" }))
            .write()
            .unwrap()
            .is_none());
    }

    #[test]
    fn refuses_values_the_server_would() {
        for bad in [
            json!({ "action": "add", "title": "  ", "period": "2026-W52" }),
            json!({ "action": "add", "title": "x".repeat(141), "period": "2026-W52" }),
            json!({ "action": "add", "title": "Ship it", "period": "2026-12" }),
            json!({ "action": "finish", "id": "a", "doneAt": -1 }),
        ] {
            assert!(change(bad).write().is_err());
        }
        assert!(
            change(json!({ "action": "add", "title": "é".repeat(140), "period": "2026-Q4" }))
                .write()
                .is_ok()
        );
    }

    #[test]
    fn changes_only_what_was_listed_and_restores_only_what_was_dropped() {
        let drop = change(json!({ "action": "drop", "id": "a" }));
        let restore = change(json!({ "action": "restore", "id": "a" }));
        remember("me".into(), vec!["a".into()]);
        assert!(is_known("me", &drop) && !is_known("me", &restore));
        assert!(!is_known("someone else", &drop));
        note_written("me", &drop, "a");
        // Reading again does not take Undo away.
        remember("me".into(), Vec::new());
        assert!(!is_known("me", &drop) && is_known("me", &restore));
        note_written("me", &restore, "a");
        assert!(is_known("me", &drop) && !is_known("me", &restore));
        remember("other".into(), Vec::new());
        assert!(!is_known("other", &restore));
        forget();
        assert!(!is_known("me", &drop));
    }

    #[test]
    fn says_what_a_refusal_means() {
        assert_eq!(
            explained("2026-W52 already has 5 open objectives (HTTP 409).".into()),
            "Five is plenty. Finish or drop one first."
        );
        assert!(explained("not found (HTTP 404)".into()).contains("no longer there"));
        assert_eq!(
            explained("Could not reach OpenTodo.".into()),
            "Could not reach OpenTodo."
        );
    }
}
