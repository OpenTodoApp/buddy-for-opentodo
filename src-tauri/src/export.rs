//! Saving a full export of the account to this computer. The data goes from the server
//! to a file in the Downloads folder and never into the window. Each export is written
//! to the server's security log, so it happens only when the user asks, after being told.

use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

use chrono::NaiveDate;
use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::{account, desktop, opentodo_api, AppState};

/// The most an export may weigh. A larger one is stopped, not saved in part.
const MAX_EXPORT_BYTES: u64 = 512 * 1024 * 1024;

/// Where the last export went, so that the window can ask to show it without naming a path.
static LAST: Mutex<Option<PathBuf>> = Mutex::new(None);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    file_name: String,
    folder: String,
}

fn file_name(day: NaiveDate, number: u32) -> String {
    let date = day.format("%Y-%m-%d");
    if number == 0 {
        format!("opentodo-export-{date}.json")
    } else {
        format!("opentodo-export-{date} ({}).json", number + 1)
    }
}

/// A new file in `folder` named for the day, never replacing one that exists.
fn create_new(folder: &Path, day: NaiveDate) -> Result<(File, PathBuf), String> {
    for number in 0..100 {
        let path = folder.join(file_name(day, number));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        // The export holds everything in the account: only its owner reads it.
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        match options.open(&path) {
            Ok(file) => return Ok((file, path)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("Could not save the export in the Downloads folder.".into()),
        }
    }
    Err("Too many exports are already in the Downloads folder.".into())
}

/// Saves the export of the connected account in the Downloads folder.
#[tauri::command]
pub async fn export_data(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Saved, String> {
    desktop::require_capture_window(&window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let folder = app
        .path()
        .download_dir()
        .map_err(|_| "This computer has no Downloads folder to save in.".to_owned())?;
    fs::create_dir_all(&folder).map_err(|_| "Could not open the Downloads folder.".to_owned())?;

    let mut response = opentodo_api::export_response(&account.server_origin, &token).await?;
    let (mut file, path) = create_new(&folder, chrono::Local::now().date_naive())?;
    let mut written: u64 = 0;
    let result: Result<(), String> = async {
        while let Some(chunk) = opentodo_api::next_chunk(&mut response).await? {
            written += chunk.len() as u64;
            if written > MAX_EXPORT_BYTES {
                return Err("The export is too large to save here.".into());
            }
            file.write_all(&chunk)
                .map_err(|_| "Could not write the export.".to_owned())?;
        }
        file.flush()
            .map_err(|_| "Could not write the export.".to_owned())
    }
    .await;
    drop(file);
    if let Err(problem) = result {
        // Half an export is worse than none.
        let _ = fs::remove_file(&path);
        return Err(problem);
    }
    let saved = Saved {
        file_name: path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        folder: folder.to_string_lossy().into_owned(),
    };
    if let Ok(mut last) = LAST.lock() {
        *last = Some(path);
    }
    Ok(saved)
}

/// Shows the last export in the file manager.
#[tauri::command]
pub fn reveal_export(window: WebviewWindow) -> Result<(), String> {
    desktop::require_capture_window(&window)?;
    let path = LAST
        .lock()
        .ok()
        .and_then(|last| last.clone())
        .ok_or("There is no export to show.")?;
    tauri_plugin_opener::reveal_item_in_dir(path)
        .map_err(|_| "Could not show the export in the file manager.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_is_named_for_its_day_and_numbered_after_the_first() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 14).unwrap();
        assert_eq!(file_name(day, 0), "opentodo-export-2026-12-14.json");
        assert_eq!(file_name(day, 1), "opentodo-export-2026-12-14 (2).json");
    }

    #[test]
    fn an_export_never_replaces_another() {
        let folder = std::env::temp_dir().join(format!("buddy-export-test-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let day = NaiveDate::from_ymd_opt(2026, 12, 14).unwrap();
        let (_, first) = create_new(&folder, day).unwrap();
        let (_, second) = create_new(&folder, day).unwrap();
        assert_ne!(first, second);
        assert!(second.to_string_lossy().contains("(2)"));
        let _ = fs::remove_dir_all(&folder);
    }
}
