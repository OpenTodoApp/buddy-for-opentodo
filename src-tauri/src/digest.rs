//! The weekly e-mail digest of the account: whether it is on, and its day and hour.
//! OpenTodo sends the e-mail; Buddy only reads and changes these settings.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

use crate::{account, desktop, opentodo_api, AppState};

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Digest {
    /// The server can send e-mail at all.
    available: bool,
    /// The account uses end-to-end encryption, which has no digest.
    encryption: bool,
    enabled: bool,
    /// 0 is Sunday.
    weekday: u8,
    hour: u8,
    time_zone: String,
    next_send_at: Option<i64>,
    last_outcome: Option<String>,
}

fn parse(value: &Value) -> Digest {
    let small = |key: &str, max: u64| {
        value
            .get(key)
            .and_then(Value::as_u64)
            .filter(|number| *number <= max)
            .and_then(|number| u8::try_from(number).ok())
            .unwrap_or_default()
    };
    let flag = |key: &str| value.get(key).and_then(Value::as_bool).unwrap_or(false);
    Digest {
        available: flag("available"),
        encryption: flag("encryption"),
        enabled: flag("enabled"),
        weekday: small("weekday", 6),
        hour: small("hour", 23),
        time_zone: value
            .get("timeZone")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .chars()
            .take(64)
            .collect(),
        next_send_at: value.get("nextSendAt").and_then(Value::as_i64),
        last_outcome: value
            .get("lastOutcome")
            .and_then(Value::as_str)
            .map(|text| text.chars().take(40).collect()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    enabled: bool,
    weekday: u8,
    hour: u8,
}

fn body(change: &Change) -> Result<Value, String> {
    if change.weekday > 6 || change.hour > 23 {
        return Err("Choose a day of the week and an hour from 0 to 23.".into());
    }
    Ok(json!({ "enabled": change.enabled, "weekday": change.weekday, "hour": change.hour }))
}

fn credentials(window: &WebviewWindow, state: &AppState) -> Result<(String, String), String> {
    desktop::require_capture_window(window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    Ok((account.server_origin, token))
}

#[tauri::command]
pub async fn get_digest(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Digest, String> {
    let (origin, token) = credentials(&window, &state)?;
    Ok(parse(
        &opentodo_api::email_digest(&origin, &token, None).await?,
    ))
}

#[tauri::command]
pub async fn set_digest(
    window: WebviewWindow,
    state: State<'_, AppState>,
    change: Change,
) -> Result<Digest, String> {
    let sent = body(&change)?;
    let (origin, token) = credentials(&window, &state)?;
    Ok(parse(
        &opentodo_api::email_digest(&origin, &token, Some(&sent)).await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_digest_is_read_with_safe_defaults() {
        let digest = parse(&json!({
            "available": true, "enabled": true, "weekday": 0, "hour": 8,
            "timeZone": "Europe/Rome", "nextSendAt": 5, "lastOutcome": "sent",
        }));
        assert_eq!((digest.weekday, digest.hour, digest.enabled), (0, 8, true));
        assert_eq!(digest.time_zone, "Europe/Rome");
        let odd = parse(&json!({ "weekday": 9, "hour": 99 }));
        assert_eq!((odd.weekday, odd.hour, odd.available), (0, 0, false));
    }

    #[test]
    fn only_a_real_day_and_hour_are_sent() {
        let sent = body(&Change {
            enabled: true,
            weekday: 1,
            hour: 7,
        })
        .unwrap();
        assert_eq!(sent, json!({ "enabled": true, "weekday": 1, "hour": 7 }));
        assert!(body(&Change {
            enabled: true,
            weekday: 7,
            hour: 7
        })
        .is_err());
        assert!(body(&Change {
            enabled: true,
            weekday: 1,
            hour: 24
        })
        .is_err());
    }
}
