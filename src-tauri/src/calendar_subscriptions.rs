//! The calendars from other places (iCalendar addresses) that OpenTodo reads and Buddy
//! shows in the Planner. An address is often private, so lists show only its host, and
//! an address typed in is sent to the server and not kept.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

use crate::{
    account, desktop,
    opentodo_api::{self, FeedCall},
    AppState,
};

const MAX_FEEDS: usize = 20;
const MAX_NAME: usize = 80;
const MAX_URL: usize = 2048;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Subscription {
    id: String,
    name: String,
    color: String,
    enabled: bool,
    /// Only the host of the address, which can carry a secret in its path.
    host: String,
    event_count: Option<u32>,
    last_success_at: Option<i64>,
    last_error: Option<String>,
    stopped_reason: Option<String>,
    warnings: Vec<String>,
}

fn short(value: Option<&str>, max: usize) -> Option<String> {
    value
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(|text| text.chars().filter(|c| !c.is_control()).take(max).collect())
}

fn color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn parse(feed: &Value) -> Option<Subscription> {
    let id = feed
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| opentodo_api::valid_path_id(id))?;
    let host = feed
        .get("url")
        .and_then(Value::as_str)
        .and_then(|url| reqwest::Url::parse(url).ok())
        .and_then(|url| url.host_str().map(str::to_owned))
        .unwrap_or_default();
    Some(Subscription {
        id: id.to_owned(),
        name: short(feed.get("name").and_then(Value::as_str), MAX_NAME).unwrap_or_default(),
        color: feed
            .get("color")
            .and_then(Value::as_str)
            .filter(|text| color(text))
            .unwrap_or("#3b82f6")
            .to_owned(),
        enabled: feed
            .get("enabled")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        host,
        event_count: feed
            .get("eventCount")
            .and_then(Value::as_u64)
            .and_then(|count| u32::try_from(count).ok()),
        last_success_at: feed.get("lastSuccessAt").and_then(Value::as_i64),
        last_error: short(feed.get("lastError").and_then(Value::as_str), 60),
        stopped_reason: short(feed.get("stoppedReason").and_then(Value::as_str), 60),
        warnings: feed
            .get("warnings")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter_map(|text| short(Some(text), 120))
            .take(5)
            .collect(),
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Subscriptions {
    /// The owner of the server has calendar feeds switched off.
    disabled: bool,
    subscriptions: Vec<Subscription>,
}

/// What the form sends. The address holds a possible secret, so the type has no `Debug`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    id: Option<String>,
    /// Empty when changing, to keep the address the server has.
    url: String,
    name: String,
    color: String,
    enabled: bool,
}

/// `webcal://` is read as `https://`, as the server does; anything else must be http(s).
fn address(url: &str) -> Result<String, String> {
    let url = url.trim();
    let url = match url.strip_prefix("webcal://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_owned(),
    };
    if url.len() > MAX_URL || !opentodo_api::valid_http_url(&url) {
        return Err("Enter the calendar's address, starting with https:// or webcal://.".into());
    }
    Ok(url)
}

fn body(draft: &Draft) -> Result<Value, String> {
    let creating = draft.id.is_none();
    let name = draft.name.trim();
    if name.chars().count() > MAX_NAME || name.chars().any(char::is_control) {
        return Err("A name is up to 80 characters.".into());
    }
    if !color(&draft.color) {
        return Err("Choose a colour.".into());
    }
    let mut body = json!({ "color": draft.color, "enabled": draft.enabled });
    let fields = body.as_object_mut().ok_or("The calendar is invalid.")?;
    if !name.is_empty() {
        fields.insert("name".into(), json!(name));
    }
    if creating || !draft.url.trim().is_empty() {
        fields.insert("url".into(), json!(address(&draft.url)?));
    }
    Ok(body)
}

fn credentials(window: &WebviewWindow, state: &AppState) -> Result<(String, String), String> {
    desktop::require_capture_window(window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    Ok((account.server_origin, token))
}

#[tauri::command]
pub async fn list_calendar_subscriptions(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Subscriptions, String> {
    let (origin, token) = credentials(&window, &state)?;
    match opentodo_api::calendar_subscriptions(&origin, &token, FeedCall::List).await {
        Ok(response) => Ok(Subscriptions {
            disabled: false,
            subscriptions: response
                .get("subscriptions")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(parse)
                .take(MAX_FEEDS)
                .collect(),
        }),
        // The whole route answers 404 `feeds_disabled` when the owner's switch is off.
        Err(problem) if problem.contains("(HTTP 404)") => Ok(Subscriptions {
            disabled: true,
            subscriptions: Vec::new(),
        }),
        Err(problem) => Err(problem),
    }
}

/// Adds a calendar, or changes the one the draft names. The server fetches it first.
#[tauri::command]
pub async fn save_calendar_subscription(
    window: WebviewWindow,
    state: State<'_, AppState>,
    draft: Draft,
    idempotency_key: String,
) -> Result<Subscription, String> {
    let sent = body(&draft)?;
    let (origin, token) = credentials(&window, &state)?;
    let call = match draft.id.as_deref() {
        Some(id) => FeedCall::Change(id, &sent),
        None => FeedCall::Create(&sent, &idempotency_key),
    };
    let response = opentodo_api::calendar_subscriptions(&origin, &token, call).await?;
    response
        .get("subscription")
        .and_then(parse)
        .ok_or_else(|| "OpenTodo did not confirm the calendar. Refresh to check.".to_owned())
}

#[tauri::command]
pub async fn refresh_calendar_subscription(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<Subscription, String> {
    let (origin, token) = credentials(&window, &state)?;
    let response =
        opentodo_api::calendar_subscriptions(&origin, &token, FeedCall::Refresh(&id)).await?;
    response
        .get("subscription")
        .and_then(parse)
        .ok_or_else(|| "OpenTodo did not confirm the refresh.".to_owned())
}

#[tauri::command]
pub async fn delete_calendar_subscription(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let (origin, token) = credentials(&window, &state)?;
    opentodo_api::calendar_subscriptions(&origin, &token, FeedCall::Delete(&id)).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft() -> Draft {
        Draft {
            id: None,
            url: "webcal://cal.example.org/me.ics?key=SECRET".into(),
            name: " Team ".into(),
            color: "#3b82f6".into(),
            enabled: true,
        }
    }

    #[test]
    fn a_list_shows_the_host_and_never_the_address() {
        let feed = parse(&json!({
            "id": "f1", "name": "Team", "color": "#ff0000", "enabled": true,
            "url": "https://cal.example.org/me.ics?key=SECRET", "eventCount": 4,
            "lastError": "timeout", "warnings": ["a", ""],
        }))
        .unwrap();
        assert_eq!(feed.host, "cal.example.org");
        assert!(!format!("{feed:?}").contains("SECRET"));
        assert_eq!(feed.warnings, ["a"]);
        assert!(parse(&json!({ "id": "../x" })).is_none());
        let odd = parse(&json!({ "id": "f2", "color": "red" })).unwrap();
        assert_eq!(odd.color, "#3b82f6");
    }

    #[test]
    fn webcal_is_sent_as_https_and_other_schemes_are_refused() {
        let sent = body(&draft()).unwrap();
        assert_eq!(sent["url"], "https://cal.example.org/me.ics?key=SECRET");
        assert_eq!(sent["name"], "Team");
        for bad in [
            "ftp://x.org/a.ics",
            "https://user:pw@x.org/a.ics",
            "not a url",
            "",
        ] {
            let mut other = draft();
            other.url = bad.into();
            assert!(body(&other).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_change_keeps_the_address_unless_a_new_one_is_typed() {
        let mut change = draft();
        change.id = Some("f1".into());
        change.url = String::new();
        let sent = body(&change).unwrap();
        assert!(sent.get("url").is_none());
        change.color = "blue".into();
        assert!(body(&change).is_err());
    }
}
