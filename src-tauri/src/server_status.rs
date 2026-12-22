//! Whether the configured OpenTodo server answers, and which version it says it
//! is, from its health route. The token goes with the request, because the server
//! tells its version only to someone signed in.

use std::time::Instant;

use serde::Serialize;
use serde_json::Value;
use tauri::{State, WebviewWindow};

use crate::{account, desktop, opentodo_api, AppState};

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// What the server calls its state, such as "ok".
    status: Option<String>,
    version: Option<String>,
    milliseconds: u64,
}

/// A short, printable text from the server, or none.
fn plain(value: Option<&Value>) -> Option<String> {
    let text = value?.as_str()?.trim();
    let shown: String = text.chars().take(40).collect();
    (!shown.is_empty() && shown.chars().all(|c| !c.is_control())).then_some(shown)
}

fn parse(health: &Value, milliseconds: u64) -> Status {
    Status {
        status: plain(health.get("status")),
        version: plain(health.get("version")),
        milliseconds,
    }
}

#[tauri::command]
pub async fn server_status(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Status, String> {
    desktop::require_capture_window(&window)?;
    let account = state.require_active_account()?;
    // Without a readable token the server can still be asked whether it answers.
    let token = account::token_for_api(&account.server_origin, &account.user_id).ok();
    let started = Instant::now();
    let health = opentodo_api::server_health(&account.server_origin, token.as_deref()).await?;
    let elapsed = started.elapsed().as_millis();
    Ok(parse(&health, u64::try_from(elapsed).unwrap_or(u64::MAX)))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::parse;

    #[test]
    fn reads_the_state_and_version_and_ignores_the_rest() {
        let status = parse(
            &json!({ "status": "ok", "version": "v1.17.2", "app_sign_in": true }),
            120,
        );
        assert_eq!(status.status.as_deref(), Some("ok"));
        assert_eq!(status.version.as_deref(), Some("v1.17.2"));
        assert_eq!(status.milliseconds, 120);
    }

    #[test]
    fn has_no_version_when_the_server_withholds_it() {
        let status = parse(&json!({ "status": "ok", "version": "" }), 5);
        assert_eq!(status.status.as_deref(), Some("ok"));
        assert!(status.version.is_none());
    }

    #[test]
    fn drops_what_is_not_plain_text() {
        let status = parse(&json!({ "status": "o\u{7}k", "version": 3 }), 5);
        assert!(status.status.is_none() && status.version.is_none());
    }
}
