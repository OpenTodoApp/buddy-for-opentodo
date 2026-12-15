//! The apps and AI apps signed in to the account, with a way to sign one out. Buddy
//! only lists them and asks OpenTodo to end one; it never sees their tokens.

use serde::Serialize;
use serde_json::Value;
use tauri::{State, WebviewWindow};

use crate::{
    account, desktop,
    opentodo_api::{self, AppList},
    AppState,
};

const MAX_ENTRIES: usize = 100;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedApp {
    id: String,
    /// `app` for a device signed in with its own token, `ai` for a connected AI app.
    kind: &'static str,
    name: String,
    /// `read` or `agent` for an AI app.
    scope: Option<String>,
    all_workspaces: bool,
    created_at: Option<i64>,
    last_used_at: Option<i64>,
}

fn text(value: &Value, key: &str, max: usize) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect()
}

fn parse(list: AppList, response: &Value) -> Vec<ConnectedApp> {
    let (key, kind) = match list {
        AppList::Apps => ("apps", "app"),
        AppList::Grants => ("grants", "ai"),
    };
    response
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let id = entry
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| opentodo_api::valid_path_id(id))?;
            let name = match list {
                AppList::Apps => text(entry, "device", 80),
                AppList::Grants => text(entry, "clientName", 80),
            };
            Some(ConnectedApp {
                id: id.to_owned(),
                kind,
                name: if name.trim().is_empty() {
                    "Unnamed app".into()
                } else {
                    name
                },
                scope: entry
                    .get("scope")
                    .and_then(Value::as_str)
                    .filter(|scope| matches!(*scope, "read" | "agent"))
                    .map(str::to_owned),
                all_workspaces: entry
                    .get("workspaces")
                    .and_then(Value::as_array)
                    .is_none_or(Vec::is_empty),
                created_at: entry.get("createdAt").and_then(Value::as_i64),
                last_used_at: entry.get("lastUsedAt").and_then(Value::as_i64),
            })
        })
        .take(MAX_ENTRIES)
        .collect()
}

fn list_of(kind: &str) -> Result<AppList, String> {
    match kind {
        "app" => Ok(AppList::Apps),
        "ai" => Ok(AppList::Grants),
        _ => Err("Choose an app or an AI app.".into()),
    }
}

fn credentials(window: &WebviewWindow, state: &AppState) -> Result<(String, String), String> {
    desktop::require_capture_window(window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    Ok((account.server_origin, token))
}

/// Both lists, apps first. The AI apps are left out when the token may not read them.
#[tauri::command]
pub async fn list_connected_apps(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<ConnectedApp>, String> {
    let (origin, token) = credentials(&window, &state)?;
    let mut all = parse(
        AppList::Apps,
        &opentodo_api::list_signed_in_apps(&origin, &token, AppList::Apps).await?,
    );
    // Only a full token may list AI apps; a refusal must not hide the other list.
    if let Ok(grants) = opentodo_api::list_signed_in_apps(&origin, &token, AppList::Grants).await {
        all.extend(parse(AppList::Grants, &grants));
    }
    Ok(all)
}

#[tauri::command]
pub async fn sign_out_connected_app(
    window: WebviewWindow,
    state: State<'_, AppState>,
    kind: String,
    id: String,
) -> Result<(), String> {
    let list = list_of(&kind)?;
    let (origin, token) = credentials(&window, &state)?;
    opentodo_api::sign_out_app(&origin, &token, list, &id).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn apps_are_named_by_their_device() {
        let apps = parse(
            AppList::Apps,
            &json!({ "apps": [
                { "id": "a1", "device": "Firefox on Linux", "createdAt": 1, "lastUsedAt": 2 },
                { "id": "../x", "device": "bad" },
                { "id": "a2", "device": " " },
            ] }),
        );
        assert_eq!(apps.len(), 2);
        assert_eq!(
            (apps[0].kind, apps[0].name.as_str()),
            ("app", "Firefox on Linux")
        );
        assert_eq!(apps[1].name, "Unnamed app");
    }

    #[test]
    fn an_ai_app_shows_its_scope_and_reach() {
        let apps = parse(
            AppList::Grants,
            &json!({ "grants": [
                { "id": "g1", "clientName": "Gemini", "scope": "agent", "workspaces": [] },
                { "id": "g2", "clientName": "Other", "scope": "root", "workspaces": ["w1"] },
            ] }),
        );
        assert_eq!(apps[0].scope.as_deref(), Some("agent"));
        assert!(apps[0].all_workspaces);
        assert_eq!(apps[1].scope, None, "an unknown scope is not shown");
        assert!(!apps[1].all_workspaces);
    }

    #[test]
    fn only_the_two_lists_can_be_asked_for() {
        assert!(list_of("ai").is_ok() && list_of("app").is_ok());
        assert!(list_of("tokens").is_err());
    }
}
