//! The note of the day, to which every capture adds one line. It is OpenTodo's own
//! daily note, made with `PUT /daily-notes/{day}` (OpenTodo 1.21 and later). A day
//! that already has a note named "Daily · YYYY-MM-DD", from before that route, keeps
//! it, so that one day never has two; a server without the route still gets such a
//! note.
//!
//! The text is read when the window asks for it, sent to that window only, and
//! never stored.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, desktop, notes, opentodo_api, AppState, Owner};

const TITLE_PREFIX: &str = "Daily · ";
const MAX_ENTRY_CHARS: usize = 5_000;
/// The longest text the API accepts.
const MAX_TEXT_CHARS: usize = 20_000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Daily {
    /// Absent until the first line of the day is added.
    id: Option<String>,
    title: String,
    text: String,
    /// The files attached to the note; links are left to OpenTodo.
    files: Vec<notes::Attachment>,
}

fn title_for(day: &str) -> String {
    format!("{TITLE_PREFIX}{day}")
}

fn valid_time(time: &str) -> bool {
    let bytes = time.as_bytes();
    bytes.len() == 5
        && bytes[2] == b':'
        && [0, 1, 3, 4].iter().all(|&at| bytes[at].is_ascii_digit())
        && time[..2].parse::<u8>().is_ok_and(|hour| hour < 24)
        && time[3..].parse::<u8>().is_ok_and(|minute| minute < 60)
}

/// One capture as a list line with its time. Later lines are indented so that
/// they stay in the same item; empty lines are dropped, as they would end it.
pub(crate) fn entry_line(time: &str, text: &str) -> String {
    let mut lines = text.trim().lines();
    let first = lines.next().unwrap_or_default().trim_end();
    let mut entry = format!("- {time} {first}");
    for line in lines {
        let line = line.trim_end();
        entry.push('\n');
        // A blank line stays blank, so a paragraph break and an indented list survive.
        if !line.is_empty() {
            entry.push_str("  ");
            entry.push_str(line);
        }
    }
    entry
}

/// The note found for a day, kept while the app runs: it saves reading every
/// note on each entry, and keeps entries going to one note.
static KNOWN: Mutex<Option<(String, String, String)>> = Mutex::new(None);
/// Entries already tried, so that a retry after a lost answer is not written twice.
static TRIED: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn remember(account: &str, day: &str, id: &str) {
    if let Ok(mut known) = KNOWN.lock() {
        *known = Some((account.to_owned(), day.to_owned(), id.to_owned()));
    }
}

/// True the second time an entry is seen.
fn is_retry(entry_id: &str) -> bool {
    let Ok(mut tried) = TRIED.lock() else {
        return false;
    };
    if tried.iter().any(|seen| seen == entry_id) {
        return true;
    }
    if tried.len() >= 64 {
        tried.remove(0);
    }
    tried.push(entry_id.to_owned());
    false
}

/// The note of the day: the one found before when it is still there, else the
/// one with its title among the account's notes.
async fn locate(
    server: &str,
    token: &str,
    account: &str,
    day: &str,
) -> Result<Option<String>, String> {
    let known = KNOWN
        .lock()
        .ok()
        .and_then(|known| known.clone())
        .filter(|(who, when, _)| who == account && when == day);
    if let Some((_, _, id)) = known {
        if let Ok(note) = opentodo_api::get_note(server, token, &id).await {
            if note.get("deleted_at").is_none_or(Value::is_null) && is_note_of(&note, day) {
                return Ok(Some(id));
            }
        }
    }
    let listed = opentodo_api::list_notes(server, token).await?;
    let found = find(&listed, day);
    if let Some(id) = &found {
        remember(account, day, id);
    }
    Ok(found)
}

/// Fails unless the note is a note of a day, so that this window cannot remove
/// or read the files of any other note.
async fn require_daily(server: &str, token: &str, note_id: &str) -> Result<(), String> {
    let note = opentodo_api::get_note(server, token, note_id).await?;
    let title = notes::title(&note);
    let titled = title
        .strip_prefix(TITLE_PREFIX)
        .is_some_and(desktop::is_day);
    let dated = notes::string(&note, "day").is_some_and(|day| desktop::is_day(&day));
    if titled || dated {
        Ok(())
    } else {
        Err("That is not a note of a day.".into())
    }
}

/// Whether a note is the note of that day: Buddy's older note named after it, or
/// OpenTodo's own daily note, which carries its day.
fn is_note_of(note: &Value, day: &str) -> bool {
    notes::title(note) == title_for(day) || notes::string(note, "day").as_deref() == Some(day)
}

/// The id of the note of that day, if it exists and is not in the Trash. A note
/// named after the day wins, so that a day written before OpenTodo's route keeps one note.
fn find(listed: &Value, day: &str) -> Option<String> {
    let open: Vec<&Value> = listed
        .get("notes")?
        .as_array()?
        .iter()
        .filter(|note| note.get("deleted_at").is_none_or(Value::is_null))
        .collect();
    let wanted = title_for(day);
    open.iter()
        .find(|note| notes::title(note) == wanted)
        .or_else(|| open.iter().find(|note| is_note_of(note, day)))
        .and_then(|note| notes::string(note, "id"))
        .filter(|id| opentodo_api::valid_path_id(id))
}

/// `current` plus a line, each on its own line of the list.
fn with_line(current: &str, line: &str) -> String {
    if current.trim().is_empty() {
        line.to_owned()
    } else {
        format!("{}\n{line}", current.trim_end_matches('\n'))
    }
}

async fn read(server: &str, token: &str, id: &str, day: &str) -> Result<Daily, String> {
    let note = opentodo_api::get_note(server, token, id).await?;
    // The list is a courtesy: the note is still shown if it cannot be read.
    let files = opentodo_api::note_attachments(server, token, id)
        .await
        .map(|found| notes::attachments(&found))
        .unwrap_or_default();
    Ok(Daily {
        id: Some(id.to_owned()),
        title: title_for(day),
        text: notes::text(&note),
        files,
    })
}

/// Today's note and its text, or an empty one while nothing was captured yet.
#[tauri::command]
pub async fn daily_note(
    app: AppHandle,
    window: WebviewWindow,
    day: String,
) -> Result<Daily, String> {
    desktop::require_capture_window(&window)?;
    if !desktop::is_day(&day) {
        return Err("The day is invalid.".into());
    }
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    match locate(&account.server_origin, &token, &account.key(), &day).await? {
        Some(id) => read(&account.server_origin, &token, &id, &day).await,
        None => Ok(Daily {
            id: None,
            title: title_for(&day),
            text: String::new(),
            files: Vec::new(),
        }),
    }
}

/// The note of the day, made empty if it does not exist yet, so that files can
/// be attached to it before the line that shows them is written.
#[tauri::command]
pub async fn daily_note_for_files(
    app: AppHandle,
    window: WebviewWindow,
    day: String,
    entry_id: String,
) -> Result<Daily, String> {
    desktop::require_capture_window(&window)?;
    if !desktop::is_day(&day) || !opentodo_api::valid_path_id(&entry_id) {
        return Err("The day is invalid.".into());
    }
    let state = app.state::<AppState>();
    let account = state.require_active_account()?;
    let server = account.server_origin.as_str();
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    crate::lookup::release();
    let id = match locate(server, &token, &account.key(), &day).await? {
        Some(id) => id,
        None => match opentodo_api::put_daily_note(server, &token, &day).await? {
            Some(made) => {
                remember(&account.key(), &day, &made);
                made
            }
            // A server before the route: the note Buddy has always made.
            None => {
                let note = opentodo_api::NewNote {
                    title: title_for(&day),
                    body: String::new(),
                    project_id: None,
                    label_ids: Vec::new(),
                    has_attachments: true,
                };
                let created = opentodo_api::create_note(server, &token, &note, &entry_id)
                    .await?
                    .id;
                remember(&account.key(), &day, &created);
                created
            }
        },
    };
    // Found by its title among this account's notes: files may be added to it.
    state.remember_created(&account, Owner::Note, &id)?;
    read(server, &token, &id, &day).await
}

/// Removes one file from the note of the day. OpenTodo cannot take this back,
/// so the window asks first; only a file listed on that note is removed.
#[tauri::command]
pub async fn remove_daily_file(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    attachment_id: String,
) -> Result<(), String> {
    desktop::require_capture_window(&window)?;
    if !opentodo_api::valid_path_id(&note_id) || !opentodo_api::valid_path_id(&attachment_id) {
        return Err("The file is invalid.".into());
    }
    let account = app.state::<AppState>().require_active_account()?;
    let server = account.server_origin.as_str();
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    require_daily(server, &token, &note_id).await?;
    let found = opentodo_api::note_attachments(server, &token, &note_id).await?;
    if !notes::attachments(&found)
        .iter()
        .any(|file| file.id == attachment_id)
    {
        return Err("That file is not on this note.".into());
    }
    opentodo_api::delete_attachment(server, &token, &attachment_id).await
}

/// What the server says about a file just uploaded.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stored {
    id: String,
    /// False when the server has the record but not the bytes.
    uploaded: bool,
    size: u64,
}

/// Reads the note's files back, so that the line is written only for files the
/// server keeps. A file it does not list is left out of the answer.
#[tauri::command]
pub async fn check_daily_files(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    ids: Vec<String>,
) -> Result<Vec<Stored>, String> {
    desktop::require_capture_window(&window)?;
    if !opentodo_api::valid_path_id(&note_id)
        || ids.len() > 10
        || !ids.iter().all(|id| opentodo_api::valid_path_id(id))
    {
        return Err("The files are invalid.".into());
    }
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    require_daily(&account.server_origin, &token, &note_id).await?;
    let found = opentodo_api::note_attachments(&account.server_origin, &token, &note_id).await?;
    Ok(stored(&found, &ids))
}

fn stored(found: &Value, ids: &[String]) -> Vec<Stored> {
    found
        .get("attachments")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|file| file.get("deleted_at").is_none_or(Value::is_null))
        .filter_map(|file| {
            let id = file.get("id").and_then(Value::as_str)?;
            ids.iter().any(|wanted| wanted == id).then(|| Stored {
                id: id.to_owned(),
                // A server that does not say is taken to have stored it.
                uploaded: file.get("uploaded").and_then(Value::as_bool) != Some(false),
                size: file.get("size").and_then(Value::as_u64).unwrap_or(0),
            })
        })
        .collect()
}

/// Adds one line to the note of the day, creating the note with the first.
///
/// The text is rewritten, only while it is the version read, so that nothing
/// waits to be merged. A note that already has lines waiting gets this one the
/// same way, by appending.
#[tauri::command]
pub async fn add_daily_entry(
    app: AppHandle,
    window: WebviewWindow,
    day: String,
    time: String,
    text: String,
    entry_id: String,
) -> Result<Daily, String> {
    desktop::require_capture_window(&window)?;
    if !desktop::is_day(&day) || !valid_time(&time) || !opentodo_api::valid_path_id(&entry_id) {
        return Err("The entry is invalid.".into());
    }
    if text.trim().is_empty() {
        return Err("Write something to add.".into());
    }
    if text.chars().count() > MAX_ENTRY_CHARS {
        return Err("An entry accepts up to 5,000 characters.".into());
    }
    let line = entry_line(&time, &text);
    let account = app.state::<AppState>().require_active_account()?;
    let server = account.server_origin.as_str();
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    crate::lookup::release();

    let retry = is_retry(&entry_id);
    let id = match locate(server, &token, &account.key(), &day).await? {
        Some(id) => id,
        None => match opentodo_api::put_daily_note(server, &token, &day).await? {
            Some(made) => {
                remember(&account.key(), &day, &made);
                made
            }
            // A server before the route: the note Buddy has always made, with this line.
            None => {
                let note = opentodo_api::NewNote {
                    title: title_for(&day),
                    body: line,
                    project_id: None,
                    label_ids: Vec::new(),
                    has_attachments: false,
                };
                let created = opentodo_api::create_note(server, &token, &note, &entry_id).await?;
                remember(&account.key(), &day, &created.id);
                return read(server, &token, &created.id, &day).await;
            }
        },
    };

    for _ in 0..2 {
        let note = opentodo_api::get_note(server, &token, &id).await?;
        let waiting = note
            .get("appends")
            .and_then(Value::as_array)
            .is_some_and(|appends| !appends.is_empty());
        if waiting {
            opentodo_api::append_text(server, &token, Owner::Note, &id, &line, &entry_id).await?;
            return read(server, &token, &id, &day).await;
        }
        if let Some(reason) = notes::locked(&note) {
            return Err(reason.into());
        }
        let current = notes::string(&note, "description").unwrap_or_default();
        // A retry after a lost answer: the line is already there.
        if retry && current.trim_end().ends_with(line.trim_end()) {
            return read(server, &token, &id, &day).await;
        }
        let body = with_line(&current, &line);
        if body.chars().count() > MAX_TEXT_CHARS {
            return Err("Today's note is full. Start a new one in OpenTodo.".into());
        }
        let version = notes::string(&note, "body_version").ok_or("The note has no version.")?;
        // None: the note changed since it was read; read it again.
        if opentodo_api::write_note_text(server, &token, &id, &body, &version)
            .await?
            .is_some()
        {
            return read(server, &token, &id, &day).await;
        }
    }
    Err("Today's note changed elsewhere. Try again.".into())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn tells_a_retry_from_a_first_try() {
        assert!(!is_retry("entry-for-the-test"));
        assert!(is_retry("entry-for-the-test"));
        assert!(!is_retry("another-entry-for-the-test"));
    }

    #[test]
    fn writes_a_line_with_its_time() {
        assert_eq!(entry_line("09:05", "call Ana"), "- 09:05 call Ana");
        assert_eq!(
            entry_line("14:30", "idea\n\nsecond line\nthird"),
            "- 14:30 idea\n\n  second line\n  third"
        );
        assert_eq!(
            entry_line("08:00", "steps\n  - one\n  - two"),
            "- 08:00 steps\n    - one\n    - two"
        );
    }

    #[test]
    fn keeps_a_picture_inside_its_entry() {
        assert_eq!(
            entry_line(
                "10:15",
                "see the plan\n![plan.png](attachment:abc)\nAttached: notes.txt"
            ),
            "- 10:15 see the plan\n  ![plan.png](attachment:abc)\n  Attached: notes.txt"
        );
    }

    #[test]
    fn reads_back_what_the_server_keeps() {
        let found = json!({ "attachments": [
            { "id": "a", "name": "one.png", "size": 7, "uploaded": true },
            { "id": "b", "name": "two.png", "deleted_at": 3 },
            { "id": "d", "name": "four.png", "uploaded": false },
            { "id": "e", "name": "other.png" },
        ] });
        let ids = vec![
            "a".to_owned(),
            "b".to_owned(),
            "c".to_owned(),
            "d".to_owned(),
        ];
        let kept = stored(&found, &ids);
        let ids: Vec<&str> = kept.iter().map(|file| file.id.as_str()).collect();
        assert_eq!(ids, ["a", "d"]);
        assert!(kept[0].uploaded && kept[0].size == 7);
        assert!(!kept[1].uploaded);
        assert!(stored(&json!({}), &["a".to_owned()]).is_empty());
    }

    #[test]
    fn checks_the_time() {
        assert!(valid_time("00:00") && valid_time("23:59"));
        assert!(!valid_time("24:00") && !valid_time("9:05") && !valid_time("12:60"));
        assert!(!valid_time("ab:cd") && !valid_time("12-30"));
    }

    #[test]
    fn finds_the_note_of_the_day_by_its_title() {
        let listed = json!({ "notes": [
            { "id": "a", "title": "Daily · 2026-12-10" },
            { "id": "b", "title": "Daily · 2026-12-11", "deleted_at": 5 },
            { "id": "c", "title": "Daily · 2026-12-11" },
            { "id": "d", "title": "Daily notes" },
        ] });
        assert_eq!(find(&listed, "2026-12-11").as_deref(), Some("c"));
        assert_eq!(find(&listed, "2026-12-10").as_deref(), Some("a"));
        assert_eq!(find(&listed, "2026-12-12"), None);
    }

    #[test]
    fn finds_opentodos_own_note_and_prefers_an_older_one_of_the_day() {
        let listed = json!({ "notes": [
            { "id": "own", "title": "Thursday", "day": "2026-12-17" },
            { "id": "gone", "title": "Friday", "day": "2026-12-18", "deleted_at": 5 },
            { "id": "old", "title": "Daily · 2026-12-16" },
            { "id": "both-own", "title": "Wednesday", "day": "2026-12-16" },
        ] });
        assert_eq!(find(&listed, "2026-12-17").as_deref(), Some("own"));
        assert_eq!(find(&listed, "2026-12-18"), None);
        assert_eq!(find(&listed, "2026-12-16").as_deref(), Some("old"));
    }

    #[test]
    fn adds_below_what_is_there() {
        assert_eq!(with_line("", "- 09:00 a"), "- 09:00 a");
        assert_eq!(
            with_line("- 09:00 a\n", "- 10:00 b"),
            "- 09:00 a\n- 10:00 b"
        );
        assert_eq!(with_line("# Day\n", "- 10:00 b"), "# Day\n- 10:00 b");
    }
}
