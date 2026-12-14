//! The account's own profile: its name and picture, read from OpenTodo and changed
//! there. The address is not shown or changed here: changing it needs a session, which
//! Buddy does not hold.

use serde::Serialize;
use serde_json::Value;
use tauri::{
    ipc::{InvokeBody, Request, Response},
    State, WebviewWindow,
};

use crate::{account, desktop, opentodo_api, AppState};

/// OpenTodo takes a picture of at most 512 KB.
const MAX_PICTURE_BYTES: usize = 512 * 1024;
const MAX_NAME_CHARS: usize = 80;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    user_id: String,
    name: String,
    /// 0 when the account has no picture.
    avatar_version: u64,
}

fn parse(response: &Value) -> Result<Profile, String> {
    let invalid = || "OpenTodo returned an invalid profile.".to_owned();
    let user = response.get("user").ok_or_else(invalid)?;
    let user_id = user
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| opentodo_api::valid_path_id(id))
        .ok_or_else(invalid)?;
    Ok(Profile {
        user_id: user_id.to_owned(),
        name: user
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .chars()
            .take(MAX_NAME_CHARS)
            .collect(),
        avatar_version: response
            .get("avatarVersion")
            .and_then(Value::as_u64)
            .unwrap_or_default(),
    })
}

/// The name to send: trimmed, 1 to 80 characters, with no control characters.
fn clean_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty()
        || name.chars().count() > MAX_NAME_CHARS
        || name.chars().any(char::is_control)
    {
        return Err("A name is 1 to 80 characters, with no line breaks.".into());
    }
    Ok(name.to_owned())
}

/// The kind of picture the bytes are, from their first bytes, or none.
fn picture_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else {
        None
    }
}

fn credentials(
    window: &WebviewWindow,
    state: &AppState,
) -> Result<(String, String, String), String> {
    desktop::require_capture_window(window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    Ok((account.server_origin, token, account.user_id))
}

#[tauri::command]
pub async fn get_profile(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Profile, String> {
    let (origin, token, _) = credentials(&window, &state)?;
    parse(&opentodo_api::get_profile(&origin, &token).await?)
}

#[tauri::command]
pub async fn set_profile_name(
    window: WebviewWindow,
    state: State<'_, AppState>,
    name: String,
) -> Result<Profile, String> {
    let name = clean_name(&name)?;
    let (origin, token, _) = credentials(&window, &state)?;
    parse(&opentodo_api::patch_profile_name(&origin, &token, &name).await?)
}

/// The picture at the version the profile names.
#[tauri::command]
pub async fn profile_picture(
    window: WebviewWindow,
    state: State<'_, AppState>,
    user_id: String,
    version: u64,
) -> Result<Response, String> {
    let (origin, token, me) = credentials(&window, &state)?;
    if user_id != me {
        return Err("Only your own picture is shown here.".into());
    }
    let bytes = opentodo_api::avatar_bytes(&origin, &token, &user_id, version).await?;
    if picture_type(&bytes).is_none() {
        return Err("OpenTodo did not return a picture.".into());
    }
    Ok(Response::new(bytes))
}

/// Sets the picture from the body, which the window has already made 256 × 256.
#[tauri::command]
pub async fn set_profile_picture(
    window: WebviewWindow,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Profile, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The picture could not be read.".into());
    };
    if bytes.is_empty() || bytes.len() > MAX_PICTURE_BYTES {
        return Err("A picture is at most 512 KB.".into());
    }
    let content_type =
        picture_type(bytes).ok_or_else(|| "Choose a PNG or JPEG picture.".to_owned())?;
    let (origin, token, _) = credentials(&window, &state)?;
    parse(&opentodo_api::put_avatar(&origin, &token, bytes.clone(), content_type).await?)
}

#[tauri::command]
pub async fn remove_profile_picture(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Profile, String> {
    let (origin, token, _) = credentials(&window, &state)?;
    parse(&opentodo_api::delete_avatar(&origin, &token).await?)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn reads_the_name_and_picture_version_and_no_address() {
        let profile = parse(&json!({
            "user": { "id": "u1", "name": "Ada", "email": "ada@example.com" },
            "avatarVersion": 3,
        }))
        .unwrap();
        assert_eq!(
            profile,
            Profile {
                user_id: "u1".into(),
                name: "Ada".into(),
                avatar_version: 3
            }
        );
        let none = parse(&json!({ "user": { "id": "u1", "name": "Ada" } })).unwrap();
        assert_eq!(none.avatar_version, 0);
        assert!(parse(&json!({ "user": { "id": "../x" } })).is_err());
        assert!(parse(&json!({})).is_err());
    }

    #[test]
    fn a_name_is_trimmed_and_bounded() {
        assert_eq!(clean_name("  Ada Lovelace ").unwrap(), "Ada Lovelace");
        assert!(clean_name("   ").is_err());
        assert!(clean_name("a\nb").is_err());
        assert!(clean_name(&"x".repeat(81)).is_err());
        assert!(clean_name(&"x".repeat(80)).is_ok());
    }

    #[test]
    fn only_png_and_jpeg_are_sent() {
        assert_eq!(picture_type(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(picture_type(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(picture_type(b"GIF89a"), None);
        assert_eq!(picture_type(b"<svg>"), None);
    }
}
