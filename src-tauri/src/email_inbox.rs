//! The secret address that turns an e-mail into a task in the Inbox. The address is a
//! secret: it is read only when the user asks, shown in the window until it is hidden,
//! never logged or stored, and the old one stops working when a new one is made.

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

use crate::{
    account, desktop,
    opentodo_api::{self, InboxCall},
    AppState,
};

const MAX_ALLOWED: usize = 50;
const MAX_ADDRESS: usize = 254;

// The address is a secret, so this type has no `Debug`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inbox {
    /// The server's operator allows e-mail capture.
    available: bool,
    address: Option<String>,
    enabled: bool,
    allowlist: Vec<String>,
    hourly_limit: Option<u32>,
}

fn parse(value: &Value) -> Inbox {
    Inbox {
        available: value
            .get("enabledByOperator")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        address: value
            .get("address")
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty() && text.len() <= MAX_ADDRESS)
            .map(str::to_owned),
        enabled: value
            .get("enabled")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        allowlist: value
            .get("allowlist")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|text| text.len() <= MAX_ADDRESS)
            .take(MAX_ALLOWED)
            .map(str::to_owned)
            .collect(),
        hourly_limit: value
            .get("hourlyLimit")
            .and_then(Value::as_u64)
            .and_then(|limit| u32::try_from(limit).ok()),
    }
}

/// A bare e-mail address: one `@`, a dot in the domain, no spaces or angle brackets.
fn bare_address(text: &str) -> bool {
    let Some((local, domain)) = text.split_once('@') else {
        return false;
    };
    text.len() <= MAX_ADDRESS
        && !local.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !domain.contains('@')
        && !text
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || "<>,;".contains(c))
}

/// The body for a change: only what the user changed, with the allowlist cleaned.
fn body(enabled: Option<bool>, allowlist: Option<&[String]>) -> Result<Value, String> {
    let mut body = serde_json::Map::new();
    if let Some(enabled) = enabled {
        body.insert("enabled".into(), json!(enabled));
    }
    if let Some(list) = allowlist {
        let mut clean: Vec<String> = Vec::new();
        for entry in list {
            let entry = entry.trim().to_lowercase();
            if entry.is_empty() || clean.contains(&entry) {
                continue;
            }
            if !bare_address(&entry) {
                return Err(format!("\"{entry}\" is not an e-mail address."));
            }
            clean.push(entry);
        }
        if clean.len() > MAX_ALLOWED {
            return Err("At most 50 senders may be listed.".into());
        }
        body.insert("allowlist".into(), json!(clean));
    }
    if body.is_empty() {
        return Err("There is nothing to change.".into());
    }
    Ok(Value::Object(body))
}

fn credentials(window: &WebviewWindow, state: &AppState) -> Result<(String, String), String> {
    desktop::require_capture_window(window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    Ok((account.server_origin, token))
}

#[tauri::command]
pub async fn get_email_inbox(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Inbox, String> {
    let (origin, token) = credentials(&window, &state)?;
    Ok(parse(
        &opentodo_api::email_inbox(&origin, &token, InboxCall::Read).await?,
    ))
}

/// Turns capture on or off and/or replaces the list of allowed senders.
#[tauri::command]
pub async fn set_email_inbox(
    window: WebviewWindow,
    state: State<'_, AppState>,
    enabled: Option<bool>,
    allowlist: Option<Vec<String>>,
) -> Result<Inbox, String> {
    let sent = body(enabled, allowlist.as_deref())?;
    let (origin, token) = credentials(&window, &state)?;
    Ok(parse(
        &opentodo_api::email_inbox(&origin, &token, InboxCall::Change(&sent)).await?,
    ))
}

/// Makes a new address. The old one stops working at once.
#[tauri::command]
pub async fn rotate_email_inbox(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Inbox, String> {
    let (origin, token) = credentials(&window, &state)?;
    Ok(parse(
        &opentodo_api::email_inbox(&origin, &token, InboxCall::Rotate).await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_inbox_is_read_without_trusting_its_size() {
        let inbox = parse(&json!({
            "enabledByOperator": true, "address": "abc@in.example.org", "enabled": true,
            "allowlist": ["a@b.co"], "hourlyLimit": 30,
        }));
        assert!(inbox.available && inbox.enabled);
        assert_eq!(inbox.address.as_deref(), Some("abc@in.example.org"));
        let empty = parse(&json!({ "enabledByOperator": false, "address": null }));
        assert!(empty.address.is_none() && !empty.available);
    }

    #[test]
    fn senders_are_bare_lowercase_addresses() {
        let list = vec![
            " Me@Example.COM ".to_owned(),
            "me@example.com".into(),
            "".into(),
        ];
        assert_eq!(
            body(None, Some(&list)).unwrap(),
            json!({ "allowlist": ["me@example.com"] })
        );
        assert!(body(None, Some(&["Me <me@example.com>".to_owned()])).is_err());
        assert!(body(None, Some(&["nobody".to_owned()])).is_err());
        assert_eq!(body(None, Some(&[])).unwrap(), json!({ "allowlist": [] }));
    }

    #[test]
    fn a_change_names_only_what_changed() {
        assert_eq!(
            body(Some(false), None).unwrap(),
            json!({ "enabled": false })
        );
        assert!(body(None, None).is_err());
        let many: Vec<String> = (0..51).map(|n| format!("u{n}@example.com")).collect();
        assert!(body(None, Some(&many)).is_err());
    }
}
