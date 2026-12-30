//! The key of an end-to-end encrypted account while Buddy runs, and what a request
//! may carry with it. The passphrase never leaves this computer: it opens the
//! account key, which the server holds only wrapped.
//!
//! It fails closed. Until the account is known to be unencrypted or is unlocked, no
//! request for its data is made, and a write Buddy does not know is refused rather
//! than sent in plain text.

use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard, PoisonError,
    },
    time::{Duration, Instant},
};

use opentodo_core::e2ee::{AccountKey, KeyRecord};
use reqwest::Method;
use serde_json::{Map, Value};

use crate::{name_cache, sealed};

pub const LOCKED: &str =
    "This account is end-to-end encrypted. Unlock it in Settings, under Account.";
/// How long an unlocked key is trusted to be the account's current one, and an
/// account to be still without encryption.
const CHECK_AFTER: Duration = Duration::from_secs(15 * 60);
/// The same, once a value did not open.
const CHECK_DOUBTED_AFTER: Duration = Duration::from_secs(60);

enum Mode {
    /// No account, or one not looked at yet.
    Closed,
    /// Not encrypted, when the server was last asked.
    Plain {
        checked: Option<Instant>,
    },
    Locked,
    Open(Arc<Session>),
}

struct State {
    /// Which server and token the mode is about.
    account: u64,
    mode: Mode,
}

static STATE: Mutex<State> = Mutex::new(State {
    account: 0,
    mode: Mode::Closed,
});

fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// An unlocked account.
pub struct Session {
    pub key: AccountKey,
    /// When the account's key record was made: a later one has another key.
    record: i64,
    seen: Mutex<Seen>,
}

#[derive(Default)]
struct Seen {
    reads_v2: bool,
    /// Whether each project is the account's own, and so encrypted.
    projects: HashMap<String, bool>,
    /// The task of each comment and time entry listed.
    tasks: HashMap<String, String>,
    /// The attachment whose file a copy shows.
    files: HashMap<String, String>,
    checked: Option<Instant>,
    doubted: bool,
}

/// The unwrapped key, ready to be used or kept by the system's credential store.
pub struct Unlocked {
    key: AccountKey,
    record: i64,
}

impl Unlocked {
    pub fn to_text(&self) -> String {
        format!("{}:{}", self.record, self.key.to_text().as_str())
    }

    pub fn from_text(text: &str) -> Option<Self> {
        let (record, key) = text.split_once(':')?;
        Some(Self {
            key: AccountKey::from_text(key)?,
            record: record.parse().ok()?,
        })
    }

    /// Deliberately slow: call it off the async runtime.
    pub fn open(record: &Record, secret: &str) -> Result<Self, String> {
        Ok(Self {
            key: record.keys.unlock(secret).map_err(|e| e.to_string())?,
            record: record.created_at,
        })
    }
}

/// `GET /api/v1/encryption/keys`: the wrapped keys, which say nothing by themselves.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    #[serde(flatten)]
    keys: KeyRecord,
    created_at: i64,
}

/// Starts working with an account. Without its key an encrypted one stays locked.
pub fn enter(server_origin: &str, token: &str, encrypted: bool, key: Option<Unlocked>) {
    let mode = match (encrypted, key) {
        (false, _) => Mode::Plain { checked: None },
        (true, None) => Mode::Locked,
        (true, Some(unlocked)) => Mode::Open(Arc::new(Session::new(unlocked))),
    };
    *state() = State {
        account: name_cache::account(server_origin, token),
        mode,
    };
}

/// Forgets the account and wipes its key.
pub fn leave() {
    *state() = State {
        account: 0,
        mode: Mode::Closed,
    };
}

/// Locks the account it is asked for, unless another has taken its place.
pub fn lock(server_origin: &str, token: &str) {
    let mut state = state();
    if state.account == name_cache::account(server_origin, token) {
        state.mode = Mode::Locked;
    }
}

/// Whether the server must be asked if an account without encryption has it by now:
/// at the first request after Buddy starts, and now and then.
pub fn plain_needs_check(server_origin: &str, token: &str) -> bool {
    let state = state();
    state.account == name_cache::account(server_origin, token)
        && match state.mode {
            Mode::Plain { checked } => checked.is_none_or(|at| at.elapsed() >= CHECK_AFTER),
            _ => false,
        }
}

/// Remembers that the server has just said the account is not encrypted.
pub fn plain_checked(server_origin: &str, token: &str) {
    let mut state = state();
    if state.account == name_cache::account(server_origin, token) {
        if let Mode::Plain { checked } = &mut state.mode {
            *checked = Some(Instant::now());
        }
    }
}

pub fn is_locked() -> bool {
    matches!(state().mode, Mode::Locked)
}

pub fn is_encrypted() -> bool {
    matches!(state().mode, Mode::Locked | Mode::Open(_))
}

/// Whether the user lets the server read Quick Add lines, for the dates in them.
static SERVER_READS_LINES: AtomicBool = AtomicBool::new(false);

pub fn server_reads_lines() -> bool {
    SERVER_READS_LINES.load(Ordering::Relaxed)
}

pub fn let_server_read_lines(allowed: bool) {
    SERVER_READS_LINES.store(allowed, Ordering::Relaxed);
}

/// The key for a request, or `None` for an account that is not encrypted.
pub fn session(server_origin: &str, token: &str) -> Result<Option<Arc<Session>>, String> {
    let state = state();
    if state.account != name_cache::account(server_origin, token) {
        return Err("The connected account changed. Try again.".into());
    }
    match &state.mode {
        Mode::Closed => Err("Connect an OpenTodo account first.".into()),
        Mode::Plain { .. } => Ok(None),
        Mode::Locked => Err(LOCKED.into()),
        Mode::Open(session) => Ok(Some(session.clone())),
    }
}

/// What a request carries, by its method and its path after `/api/v1`.
#[derive(Debug, PartialEq)]
pub enum Route<'a> {
    /// No text of the user's: reads, deletions, dates, and settings.
    Clear,
    /// Clear while its body has none of the entity's texts.
    ClearWithout(&'static str),
    /// A new row, whose identifier the server chooses.
    Create(&'static str),
    Change(&'static str, &'a str),
    /// A comment on this task.
    Comment(&'a str),
    /// A time entry, whose body names the task.
    Time,
    Append(&'static str, &'a str),
    ToTask(&'a str),
    Split(&'a str),
    HabitLog,
    /// Favourites, which are only identifiers. The sync protocol could carry any text.
    Sync,
    /// A file or link for this row.
    Attach(&'static str, &'a str),
    /// A whole line or recording, read by the server.
    ReadByServer,
    Unknown,
}

fn entity(collection: &str) -> Option<&'static str> {
    Some(match collection {
        "tasks" => "task",
        "projects" => "project",
        "labels" => "label",
        "sections" => "section",
        "notes" => "note",
        "objectives" => "objective",
        _ => return None,
    })
}

pub fn route<'a>(method: &Method, path: &[&'a str]) -> Route<'a> {
    if *method == Method::GET || *method == Method::DELETE {
        return Route::Clear;
    }
    let posts = *method == Method::POST;
    let patches = *method == Method::PATCH;
    match *path {
        ["me", ..]
        | ["reminders", ..]
        | ["notifications", ..]
        | ["notification-channels", ..]
        | ["calendar-feeds", ..]
        | ["email-inbox", ..]
        | ["trash", "purge"]
        | ["time-entries", "stop"]
        | ["comments", _, "reactions"]
        | ["daily-notes", _]
        | ["tasks", _, "occurrences", _, "complete" | "skip"] => Route::Clear,
        ["tasks", _, "occurrences", _] if patches => Route::ClearWithout("task"),
        [collection] if posts && entity(collection).is_some() => {
            Route::Create(entity(collection).unwrap_or_default())
        }
        [collection, id] if patches && entity(collection).is_some() => {
            Route::Change(entity(collection).unwrap_or_default(), id)
        }
        ["tasks", task, "comments"] if posts => Route::Comment(task),
        ["comments", id] if patches => Route::Change("comment", id),
        ["time-entries"] if posts => Route::Time,
        ["time-entries", id] if patches => Route::Change("time_entry", id),
        ["tasks", id, "note", "append"] if posts => Route::Append("task", id),
        ["notes", id, "append"] if posts => Route::Append("note", id),
        ["notes", id, "to-task"] if posts => Route::ToTask(id),
        ["tasks", id, "split"] if posts => Route::Split(id),
        ["habits", _, "log"] if posts => Route::HabitLog,
        ["sync"] if posts => Route::Sync,
        ["tasks", id, "attachments"] if posts => Route::Attach("task", id),
        ["notes", id, "attachments"] if posts => Route::Attach("note", id),
        ["quick-add", "parse"] | ["voice", ..] => Route::ReadByServer,
        _ => Route::Unknown,
    }
}

impl Session {
    pub(crate) fn new(unlocked: Unlocked) -> Self {
        Self {
            key: unlocked.key,
            record: unlocked.record,
            seen: Mutex::default(),
        }
    }

    fn seen(&self) -> MutexGuard<'_, Seen> {
        self.seen.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether the server is known to be new enough for what Buddy writes.
    pub fn reads_v2(&self) -> bool {
        self.seen().reads_v2
    }

    pub fn learn_reads_v2(&self) {
        self.seen().reads_v2 = true;
    }

    /// Whether the key must be compared with the account's record before it is used
    /// again: encryption may have been turned off, or on again with another key.
    pub fn needs_check(&self) -> bool {
        let seen = self.seen();
        let trusted_for = if seen.doubted {
            CHECK_DOUBTED_AFTER
        } else {
            CHECK_AFTER
        };
        seen.checked.is_none_or(|at| at.elapsed() >= trusted_for)
    }

    /// Whether `record` still holds this key; `None` when the account has none.
    pub fn is_current(&self, record: Option<&Record>) -> bool {
        let current = record.is_some_and(|record| record.created_at == self.record);
        if current {
            let mut seen = self.seen();
            seen.checked = Some(Instant::now());
            seen.doubted = false;
        }
        current
    }

    /// Opens an answer and remembers what it says of projects and files.
    pub fn open(&self, answer: &mut Value) {
        let found = sealed::open(&self.key, answer);
        let mut seen = self.seen();
        for (id, own) in found.projects {
            learn(&mut seen, id, own);
        }
        seen.tasks.extend(found.children);
        seen.files.extend(found.files);
        seen.doubted |= found.unreadable;
    }

    pub fn known_project(&self, id: &str) -> Option<bool> {
        self.seen().projects.get(id).copied()
    }

    pub fn learn_project(&self, project: &Value) -> bool {
        let own = sealed::own_project(&self.key, project);
        match project.get("id").and_then(Value::as_str) {
            Some(id) => learn(&mut self.seen(), id.to_owned(), own),
            None => own,
        }
    }

    pub fn task_of(&self, child: &str) -> Option<String> {
        self.seen().tasks.get(child).cloned()
    }

    /// The file as it was before it was encrypted, or as it is when it was not.
    pub fn open_file(&self, attachment: &str, file: Vec<u8>) -> Result<Vec<u8>, String> {
        if !opentodo_core::e2ee::is_encrypted_file(&file) {
            return Ok(file);
        }
        let original = self.seen().files.get(attachment).cloned();
        [Some(attachment.to_owned()), original]
            .into_iter()
            .flatten()
            .find_map(|id| self.key.open_file(&id, &file).ok())
            .ok_or_else(|| "This file could not be decrypted with your key.".into())
    }
}

/// Once a project is known to be the account's own, nothing makes it a shared one.
fn learn(seen: &mut Seen, id: String, own: bool) -> bool {
    let known = seen.projects.entry(id).or_insert(own);
    *known |= own;
    *known
}

/// The texts of a body, taken out of it.
pub fn take_texts(entity: &str, body: &mut Map<String, Value>) -> Map<String, Value> {
    let mut texts = Map::new();
    let fields = sealed::content_fields(entity).iter().copied();
    for name in fields.chain((entity == "task").then_some("fields")) {
        if let Some(value) = body.remove(name) {
            if !value.is_null() && value != "" {
                texts.insert(name.to_owned(), value);
            }
        }
    }
    texts
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn unlocked(record: i64) -> Unlocked {
        Unlocked::from_text(&format!("{record}:{}", "A".repeat(43))).unwrap()
    }

    fn routed<'a>(method: &str, path: &'a str) -> Route<'a> {
        let path: Vec<&str> = path.split('/').collect();
        route(&method.parse().unwrap(), &path)
    }

    #[test]
    fn the_kept_key_reads_back_with_the_record_it_belongs_to() {
        let text = unlocked(42).to_text();
        let read = Unlocked::from_text(&text).unwrap();
        assert_eq!((read.record, read.to_text()), (42, text));
        assert!(Unlocked::from_text("42").is_none());
        assert!(Unlocked::from_text("42:short").is_none());
    }

    #[test]
    fn every_write_that_can_hold_text_is_recognised() {
        assert_eq!(routed("POST", "tasks"), Route::Create("task"));
        assert_eq!(routed("PATCH", "notes/n1"), Route::Change("note", "n1"));
        assert_eq!(routed("POST", "tasks/t1/comments"), Route::Comment("t1"));
        assert_eq!(
            routed("PATCH", "comments/c1"),
            Route::Change("comment", "c1")
        );
        assert_eq!(routed("POST", "time-entries"), Route::Time);
        assert_eq!(
            routed("PATCH", "time-entries/e1"),
            Route::Change("time_entry", "e1")
        );
        assert_eq!(
            routed("POST", "tasks/t1/note/append"),
            Route::Append("task", "t1")
        );
        assert_eq!(routed("POST", "notes/n1/to-task"), Route::ToTask("n1"));
        assert_eq!(routed("POST", "tasks/t1/split"), Route::Split("t1"));
        assert_eq!(routed("POST", "habits/t1/log"), Route::HabitLog);
        assert_eq!(
            routed("POST", "notes/n1/attachments"),
            Route::Attach("note", "n1")
        );
        assert_eq!(
            routed("PATCH", "tasks/t1/occurrences/2026-12-28"),
            Route::ClearWithout("task")
        );
        assert_eq!(routed("POST", "quick-add/parse"), Route::ReadByServer);
        assert_eq!(routed("POST", "voice/transcribe"), Route::ReadByServer);
    }

    #[test]
    fn a_write_without_text_passes_and_an_unknown_one_does_not() {
        for (method, path) in [
            ("GET", "tasks"),
            ("DELETE", "tasks/t1"),
            ("POST", "reminders"),
            ("PUT", "me/email-digest"),
            ("POST", "time-entries/stop"),
            ("PUT", "daily-notes/2026-12-28"),
            ("PUT", "comments/c1/reactions"),
            ("POST", "tasks/t1/occurrences/2026-12-28/skip"),
        ] {
            assert_eq!(routed(method, path), Route::Clear, "{method} {path}");
        }
        assert_eq!(routed("POST", "sync"), Route::Sync);
        for (method, path) in [("POST", "views"), ("PUT", "notes/n1"), ("PUT", "sync")] {
            assert_eq!(routed(method, path), Route::Unknown, "{method} {path}");
        }
    }

    #[test]
    fn a_project_of_the_account_never_becomes_a_shared_one() {
        let session = Session::new(unlocked(1));
        assert_eq!(session.known_project("p1"), None);
        session.open(&mut json!({ "projects": [
            { "id": "p1", "name": "Home" }, { "id": "p2", "name": "Team", "role": "editor" },
        ] }));
        assert_eq!(session.known_project("p1"), Some(true));
        assert_eq!(session.known_project("p2"), Some(false));
        assert!(session.learn_project(&json!({ "id": "p1", "name": "Home", "role": "owner" })));
        assert!(session.learn_project(&json!({ "id": "p2", "name": "Team" })));
    }

    #[test]
    fn a_key_is_checked_at_first_and_refused_for_another_record() {
        let record = |created_at| Record {
            keys: serde_json::from_value(json!({ "kdf": 1, "salt": "", "iterations": 600_000,
                "wrappedByPassphrase": "", "wrappedByRecovery": "" }))
            .unwrap(),
            created_at,
        };
        let session = Session::new(unlocked(1));
        assert!(session.needs_check());
        assert!(!session.is_current(Some(&record(2))));
        assert!(!session.is_current(None));
        assert!(session.needs_check());
        assert!(session.is_current(Some(&record(1))));
        assert!(!session.needs_check());
    }

    #[test]
    fn takes_the_texts_out_of_a_body() {
        let mut body =
            json!({ "title": "A", "description": "", "priority": 1, "fields": { "f": 1 } });
        let texts = take_texts("task", body.as_object_mut().unwrap());
        assert_eq!(body, json!({ "priority": 1 }));
        assert_eq!(
            Value::Object(texts),
            json!({ "title": "A", "fields": { "f": 1 } })
        );
    }
}
