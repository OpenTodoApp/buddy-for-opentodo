//! The channels that deliver the account's notifications (ntfy, Pushover, Gotify, or a
//! signed webhook): listing, adding, changing, testing, and reading their deliveries.
//! The server keeps every secret and never returns one, apart from a webhook's signing
//! secret, once. What is typed in here (a token, a key, an address) goes to the server and
//! is neither kept nor logged, and the draft that holds it has no `Debug`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

use crate::{
    account, desktop,
    opentodo_api::{self, ChannelCall},
    AppState,
};

const KINDS: [&str; 4] = ["ntfy", "pushover", "gotify", "webhook"];
const EVENTS: [&str; 5] = ["reminder", "assigned", "mentioned", "unblocked", "page"];
const MAX_NAME: usize = 60;
const MAX_URL: usize = 2048;
const MAX_SECRET: usize = 500;
const MAX_CHANNELS: usize = 20;
const MAX_DELIVERIES: usize = 50;
const MAX_ERROR: usize = 200;

fn short(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(|text| text.chars().take(MAX_ERROR).collect())
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    id: String,
    kind: String,
    name: String,
    url: String,
    topic: String,
    events: Vec<String>,
    include_titles: bool,
    enabled: bool,
    disabled_reason: Option<String>,
    token_set: bool,
    user_key_set: bool,
    secret_set: bool,
    last_ok_at: Option<i64>,
    last_error: Option<String>,
}

fn parse_channel(channel: &Value) -> Option<Channel> {
    let id = channel
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| opentodo_api::valid_path_id(id))?;
    let text = |key: &str| channel.get(key).and_then(Value::as_str).unwrap_or_default();
    let flag = |key: &str| channel.get(key).and_then(Value::as_bool).unwrap_or(false);
    Some(Channel {
        id: id.to_owned(),
        kind: text("kind").chars().take(20).collect(),
        name: text("name").chars().take(MAX_NAME).collect(),
        url: text("url").chars().take(MAX_URL).collect(),
        topic: text("topic").chars().take(64).collect(),
        events: channel
            .get("events")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|event| EVENTS.contains(event))
            .map(str::to_owned)
            .collect(),
        include_titles: flag("includeTitles"),
        enabled: flag("enabled"),
        disabled_reason: short(channel.get("disabledReason").and_then(Value::as_str)),
        token_set: flag("tokenSet"),
        user_key_set: flag("userKeySet"),
        secret_set: flag("secretSet"),
        last_ok_at: channel.get("lastOkAt").and_then(Value::as_i64),
        last_error: short(channel.get("lastError").and_then(Value::as_str)),
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelList {
    /// The owner of the server has channels switched off.
    disabled: bool,
    channels: Vec<Channel>,
}

/// What the form sends. It holds secrets, so it is never printed.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    id: Option<String>,
    kind: String,
    name: String,
    url: String,
    topic: String,
    token: String,
    user_key: String,
    events: Vec<String>,
    include_titles: bool,
    enabled: bool,
    rotate_secret: bool,
}

fn plain(text: &str, max: usize) -> bool {
    text.chars().count() <= max && !text.chars().any(char::is_control)
}

/// The body to send for a draft, checked as far as Buddy can. The server checks the rest.
fn body(draft: &Draft) -> Result<Value, String> {
    let creating = draft.id.is_none();
    let name = draft.name.trim();
    if name.is_empty() || !plain(name, MAX_NAME) {
        return Err("A name is 1 to 60 characters.".into());
    }
    if !KINDS.contains(&draft.kind.as_str()) {
        return Err("Choose ntfy, Pushover, Gotify, or webhook.".into());
    }
    let mut events: Vec<&str> = Vec::new();
    for event in &draft.events {
        if !EVENTS.contains(&event.as_str()) {
            return Err("Choose from the events listed.".into());
        }
        if !events.contains(&event.as_str()) {
            events.push(event);
        }
    }
    if events.is_empty() {
        return Err("Choose at least one event to deliver.".into());
    }
    let url = draft.url.trim();
    if !url.is_empty() && (url.len() > MAX_URL || !opentodo_api::valid_http_url(url)) {
        return Err("Enter an address that starts with http or https.".into());
    }
    let topic = draft.topic.trim();
    if draft.kind == "ntfy"
        && !(1..=64).contains(&topic.chars().count())
        && (creating || !topic.is_empty())
        || !topic
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("A topic is 1 to 64 letters, digits, - or _.".into());
    }
    let (token, user_key) = (draft.token.trim(), draft.user_key.trim());
    if !plain(token, MAX_SECRET) || !plain(user_key, MAX_SECRET) {
        return Err("A token or key is up to 500 characters, on one line.".into());
    }
    if creating {
        let missing = match draft.kind.as_str() {
            "gotify" => url.is_empty() || token.is_empty(),
            "pushover" => token.is_empty() || user_key.is_empty(),
            "webhook" => url.is_empty(),
            _ => false,
        };
        if missing {
            return Err(match draft.kind.as_str() {
                "gotify" => "Gotify needs an address and its application token.",
                "pushover" => "Pushover needs its application token and your user key.",
                _ => "A webhook needs an address.",
            }
            .into());
        }
    }
    let mut body = json!({
        "name": name,
        "events": events,
        "includeTitles": draft.include_titles,
        "enabled": draft.enabled,
    });
    let fields = body.as_object_mut().ok_or("The channel is invalid.")?;
    if creating {
        fields.insert("kind".into(), json!(draft.kind));
    }
    if !url.is_empty() {
        fields.insert("url".into(), json!(url));
    }
    if draft.kind == "ntfy" && !topic.is_empty() {
        fields.insert("topic".into(), json!(topic));
    }
    // A stored token or key is replaced only when a new one is typed.
    if !token.is_empty() {
        fields.insert("token".into(), json!(token));
    }
    if !user_key.is_empty() {
        fields.insert("userKey".into(), json!(user_key));
    }
    if !creating && draft.rotate_secret && draft.kind == "webhook" {
        fields.insert("rotateSecret".into(), json!(true));
    }
    Ok(body)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    channel: Channel,
    /// A webhook's signing secret, shown once and never kept.
    secret: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    delivered: bool,
    status_code: Option<u16>,
    error: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Delivery {
    id: String,
    event: String,
    status: String,
    attempts: u32,
    last_status_code: Option<u16>,
    last_error: Option<String>,
    created_at: Option<i64>,
    delivered_at: Option<i64>,
}

fn parse_deliveries(response: &Value) -> Vec<Delivery> {
    response
        .get("deliveries")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|delivery| {
            let id = delivery
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| opentodo_api::valid_path_id(id))?;
            let text = |key: &str| {
                delivery
                    .get(key)
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .chars()
                    .take(30)
                    .collect::<String>()
            };
            Some(Delivery {
                id: id.to_owned(),
                event: text("event"),
                status: text("status"),
                attempts: delivery
                    .get("attempts")
                    .and_then(Value::as_u64)
                    .and_then(|attempts| u32::try_from(attempts).ok())
                    .unwrap_or_default(),
                last_status_code: delivery
                    .get("lastStatusCode")
                    .and_then(Value::as_u64)
                    .and_then(|code| u16::try_from(code).ok()),
                last_error: short(delivery.get("lastError").and_then(Value::as_str)),
                created_at: delivery.get("createdAt").and_then(Value::as_i64),
                delivered_at: delivery.get("deliveredAt").and_then(Value::as_i64),
            })
        })
        .take(MAX_DELIVERIES)
        .collect()
}

fn credentials(window: &WebviewWindow, state: &AppState) -> Result<(String, String), String> {
    desktop::require_capture_window(window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    Ok((account.server_origin, token))
}

/// The account's channels, or that the server's owner has switched them off.
#[tauri::command]
pub async fn list_channels(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<ChannelList, String> {
    let (origin, token) = credentials(&window, &state)?;
    match opentodo_api::notification_channels(&origin, &token, ChannelCall::List).await {
        Ok(response) => Ok(ChannelList {
            disabled: false,
            channels: response
                .get("channels")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(parse_channel)
                .take(MAX_CHANNELS)
                .collect(),
        }),
        // This route names no channel, so a 404 here is the owner's switch.
        Err(problem) if problem.contains("(HTTP 404)") => Ok(ChannelList {
            disabled: true,
            channels: Vec::new(),
        }),
        Err(problem) => Err(problem),
    }
}

/// Adds a channel, or changes the one the draft names.
#[tauri::command]
pub async fn save_channel(
    window: WebviewWindow,
    state: State<'_, AppState>,
    draft: Draft,
    idempotency_key: String,
) -> Result<Saved, String> {
    let sent = body(&draft)?;
    let (origin, token) = credentials(&window, &state)?;
    let call = match draft.id.as_deref() {
        Some(id) => ChannelCall::Change(id, &sent),
        None => ChannelCall::Create(&sent, &idempotency_key),
    };
    let response = opentodo_api::notification_channels(&origin, &token, call).await?;
    let channel_value = response.get("channel").unwrap_or(&response);
    let channel = parse_channel(channel_value)
        .ok_or("OpenTodo did not confirm the channel. Refresh to check.")?;
    let secret = response
        .get("secret")
        .or_else(|| channel_value.get("secret"))
        .and_then(Value::as_str)
        .filter(|secret| !secret.is_empty() && secret.len() <= MAX_SECRET)
        .map(str::to_owned);
    Ok(Saved { channel, secret })
}

#[tauri::command]
pub async fn delete_channel(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let (origin, token) = credentials(&window, &state)?;
    opentodo_api::notification_channels(&origin, &token, ChannelCall::Delete(&id)).await?;
    Ok(())
}

/// Sends a test message through a channel now.
#[tauri::command]
pub async fn test_channel(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<TestResult, String> {
    let (origin, token) = credentials(&window, &state)?;
    let result =
        opentodo_api::notification_channels(&origin, &token, ChannelCall::Test(&id)).await?;
    Ok(TestResult {
        delivered: result
            .get("delivered")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        status_code: result
            .get("statusCode")
            .and_then(Value::as_u64)
            .and_then(|code| u16::try_from(code).ok()),
        error: short(result.get("error").and_then(Value::as_str)),
    })
}

/// The latest deliveries of a channel, newest first.
#[tauri::command]
pub async fn channel_deliveries(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<Delivery>, String> {
    let (origin, token) = credentials(&window, &state)?;
    let response =
        opentodo_api::notification_channels(&origin, &token, ChannelCall::Deliveries(&id)).await?;
    Ok(parse_deliveries(&response))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft(kind: &str) -> Draft {
        Draft {
            id: None,
            kind: kind.into(),
            name: "Phone".into(),
            url: String::new(),
            topic: String::new(),
            token: String::new(),
            user_key: String::new(),
            events: vec!["reminder".into()],
            include_titles: false,
            enabled: true,
            rotate_secret: false,
        }
    }

    #[test]
    fn a_channel_shows_no_secret_only_that_one_is_set() {
        let channel = parse_channel(&json!({
            "id": "c1", "kind": "gotify", "name": "Home", "url": "https://g.example",
            "events": ["reminder", "bogus"], "includeTitles": true, "enabled": false,
            "disabledReason": "too_many_failures", "tokenSet": true, "token": "SECRET",
            "lastError": " timeout ",
        }))
        .unwrap();
        assert_eq!(channel.events, ["reminder"]);
        assert!(channel.token_set && !channel.enabled);
        assert_eq!(channel.last_error.as_deref(), Some("timeout"));
        assert!(!format!("{channel:?}").contains("SECRET"));
        assert!(parse_channel(&json!({ "id": "../x" })).is_none());
    }

    #[test]
    fn each_kind_needs_what_the_server_needs() {
        let mut ntfy = draft("ntfy");
        assert!(body(&ntfy).is_err(), "ntfy needs a topic");
        ntfy.topic = "my-topic_1".into();
        let sent = body(&ntfy).unwrap();
        assert_eq!(sent["kind"], "ntfy");
        assert!(sent.get("url").is_none(), "ntfy defaults to its own server");
        let mut gotify = draft("gotify");
        assert!(body(&gotify).is_err());
        gotify.url = "https://g.example".into();
        gotify.token = "app".into();
        assert_eq!(body(&gotify).unwrap()["token"], "app");
        let mut pushover = draft("pushover");
        pushover.token = "app".into();
        assert!(body(&pushover).is_err(), "needs the user key too");
        pushover.user_key = "user".into();
        assert!(body(&pushover).is_ok());
        let mut hook = draft("webhook");
        assert!(body(&hook).is_err());
        hook.url = "https://hooks.example/x".into();
        assert!(body(&hook).is_ok());
    }

    #[test]
    fn a_draft_is_checked_before_it_is_sent() {
        let mut hook = draft("webhook");
        hook.url = "ftp://example.com".into();
        assert!(body(&hook).is_err());
        hook.url = "https://user:pw@example.com".into();
        assert!(body(&hook).is_err(), "no credentials in an address");
        hook.url = "https://example.com".into();
        hook.events = vec![];
        assert!(body(&hook).is_err());
        hook.events = vec!["nonsense".into()];
        assert!(body(&hook).is_err());
        hook.events = vec!["page".into(), "page".into()];
        assert_eq!(body(&hook).unwrap()["events"], json!(["page"]));
        hook.name = "  ".into();
        assert!(body(&hook).is_err());
    }

    #[test]
    fn a_change_sends_a_secret_only_when_one_is_typed() {
        let mut gotify = draft("gotify");
        gotify.id = Some("c1".into());
        gotify.url = "https://g.example".into();
        let sent = body(&gotify).unwrap();
        assert!(sent.get("token").is_none() && sent.get("kind").is_none());
        gotify.token = "new".into();
        assert_eq!(body(&gotify).unwrap()["token"], "new");
        let mut hook = draft("webhook");
        hook.id = Some("c2".into());
        hook.rotate_secret = true;
        assert_eq!(body(&hook).unwrap()["rotateSecret"], true);
    }

    #[test]
    fn deliveries_are_listed_with_their_outcome() {
        let list = parse_deliveries(&json!({ "deliveries": [
            { "id": "d1", "event": "reminder", "status": "failed", "attempts": 3,
              "lastStatusCode": 500, "lastError": "boom", "createdAt": 5 },
            { "id": "../x" },
        ] }));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].last_status_code, Some(500));
        assert_eq!(list[0].attempts, 3);
    }
}
