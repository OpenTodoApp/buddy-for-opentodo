//! Sends a request to the user's server. For an end-to-end encrypted account this
//! is where its texts are sealed on the way out and opened on the way in, so that
//! the rest of Buddy works with plain text and cannot send any by mistake.

use std::time::{SystemTime, UNIX_EPOCH};

use opentodo_core::e2ee::is_envelope;
use reqwest::{header, Client, Method, Request, RequestBuilder, StatusCode};
use serde_json::{json, Map, Value};

use crate::{
    favourites,
    opentodo_api::{self, Raw},
    sealed,
    vault::{self, Record, Route, Session},
};

/// A task or note comes with its whole text.
const MAX_ROW_BYTES: usize = 4 * 1024 * 1024;
/// Stands in for a name OpenTodo requires, until the encrypted one can be written:
/// the server chooses the identifier that the encryption is bound to. It has the form
/// of an encrypted value and opens with no key, because OpenTodo's web app encrypts
/// readable text as soon as it sees it, and could write a readable placeholder over
/// the name. It never changes: a repeated request must have the same content. Its
/// stamp is 1, the earliest there is, or the name written after it would lose.
const PLACEHOLDER: &str = "enc:v2:AAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
/// The first OpenTodo whose apps read the values Buddy writes.
const OLDEST_SERVER: (u32, u32) = (1, 13);
const OLD_SERVER: &str = "Update OpenTodo to 1.13.0 or newer to change an end-to-end \
     encrypted account from Buddy.";
const REFUSED: &str =
    "Buddy cannot send this for an end-to-end encrypted account. Do it in OpenTodo.";
const NO_FILES: &str = "OpenTodo does not take encrypted files or links from other apps yet. \
     Attach it in OpenTodo.";
const TYPED_FIELD: &str = "OpenTodo does not take an encrypted value for this kind of field \
     from other apps yet. Change it in OpenTodo.";
const UNLISTED: &str = "Reload the task to change this.";

/// An answer, with its texts opened. `value` is null when the request was refused.
pub struct Reply {
    pub status: StatusCode,
    pub body: Vec<u8>,
    pub value: Value,
    pub replayed: bool,
}

/// Whether the user agreed that the server reads what a request says.
#[derive(Clone, Copy, PartialEq)]
pub enum Reading {
    Refused,
    Agreed,
}

pub async fn deliver(
    request: RequestBuilder,
    token: &str,
    max_bytes: usize,
    reading: Reading,
) -> Result<Reply, String> {
    let (client, request) = request.build_split();
    let request = request.map_err(|_| "Could not prepare the request.".to_owned())?;
    let origin = request.url().origin().ascii_serialization();
    let path = request.url().path().to_owned();
    let path: Vec<&str> = path
        .strip_prefix("/api/v1/")
        .unwrap_or_default()
        .split('/')
        .collect();
    let call = Call {
        client,
        origin,
        token,
        max_bytes,
    };
    // About the server and the account itself; asked before the account is unlocked.
    if *request.method() == Method::GET && matches!(*path, ["health"] | ["me"]) {
        return reply(call.transmit(request).await?, None);
    }
    match vault::session(&call.origin, token)? {
        None => {
            call.check_plain(request.method()).await?;
            call.send_plain(request).await
        }
        Some(session) => {
            call.check(&session).await?;
            call.check_server(&session, request.method()).await?;
            call.send_sealed(&session, request, &path, reading).await
        }
    }
}

fn reply(raw: Raw, session: Option<&Session>) -> Result<Reply, String> {
    let mut value = Value::Null;
    if raw.status.is_success() && !raw.body.is_empty() {
        value = parsed(&raw.body)?;
        if let Some(session) = session {
            session.open(&mut value);
        }
    }
    Ok(Reply {
        status: raw.status,
        body: raw.body,
        value,
        replayed: raw.replayed,
    })
}

fn parsed(body: &[u8]) -> Result<Value, String> {
    serde_json::from_slice(body)
        .map_err(|_| "OpenTodo returned an invalid JSON response.".to_owned())
}

/// The JSON object a request writes; empty when it has no body.
fn body_of(request: &Request) -> Result<Map<String, Value>, String> {
    match request.body().map(reqwest::Body::as_bytes) {
        None | Some(Some([])) => Ok(Map::new()),
        Some(Some(bytes)) => serde_json::from_slice(bytes).map_err(|_| REFUSED.into()),
        // A stream, such as a file: only a route that expects one lets it pass.
        Some(None) => Err(REFUSED.into()),
    }
}

fn with_body(mut request: Request, body: Map<String, Value>) -> Request {
    *request.body_mut() = Some(Value::Object(body).to_string().into());
    request.headers_mut().remove(header::CONTENT_LENGTH);
    request
}

fn collection(entity: &str) -> &'static str {
    match entity {
        "task" => "tasks",
        "project" => "projects",
        "label" => "labels",
        "section" => "sections",
        "note" => "notes",
        "objective" => "objectives",
        "comment" => "comments",
        _ => "time-entries",
    }
}

struct Call<'a> {
    client: Client,
    origin: String,
    token: &'a str,
    max_bytes: usize,
}

impl Call<'_> {
    async fn transmit(&self, request: Request) -> Result<Raw, String> {
        opentodo_api::transmit(&self.client, request, self.token, self.max_bytes).await
    }

    fn request(&self, method: Method, path: &str) -> RequestBuilder {
        self.client
            .request(method, format!("{}/api/v1{path}", self.origin))
            .bearer_auth(self.token)
    }

    /// An answer as the server sent it, or why there is none.
    async fn raw(&self, request: RequestBuilder) -> Result<Value, String> {
        let request = request
            .build()
            .map_err(|_| "Could not prepare the request.")?;
        let raw = opentodo_api::transmit(&self.client, request, self.token, MAX_ROW_BYTES).await?;
        if !raw.status.is_success() {
            return Err(opentodo_api::describe_api_error(
                raw.status, &raw.body, self.token,
            ));
        }
        if raw.body.is_empty() {
            return Ok(Value::Null);
        }
        parsed(&raw.body)
    }

    async fn row(&self, entity: &str, id: &str) -> Result<Value, String> {
        if !opentodo_api::valid_path_id(id) {
            return Err("The identifier is invalid.".into());
        }
        let path = format!("/{}/{id}", collection(entity));
        self.raw(self.request(Method::GET, &path)).await
    }

    /// Asks now and then whether encryption was turned on in OpenTodo, before anything
    /// is written in plain text. Without an answer a write is not sent; a read may be,
    /// since `send_plain` recognises encrypted text.
    async fn check_plain(&self, method: &Method) -> Result<(), String> {
        if !vault::plain_needs_check(&self.origin, self.token) {
            return Ok(());
        }
        match read_record(&self.client, &self.origin, self.token).await {
            Ok(None) => {
                vault::plain_checked(&self.origin, self.token);
                Ok(())
            }
            Ok(Some(_)) => {
                vault::lock(&self.origin, self.token);
                Err(vault::LOCKED.into())
            }
            Err(_) if *method == Method::GET => Ok(()),
            Err(error) => Err(error),
        }
    }

    /// For an account that is not encrypted, as far as Buddy knows. Encryption can be
    /// turned on in OpenTodo between two checks, and shows in the first text read
    /// after it.
    async fn send_plain(&self, request: Request) -> Result<Reply, String> {
        let raw = self.transmit(request).await?;
        const MARK: &[u8] = b"\"enc:v";
        if raw.status.is_success()
            && raw.body.windows(MARK.len()).any(|bytes| bytes == MARK)
            && read_record(&self.client, &self.origin, self.token)
                .await?
                .is_some()
        {
            vault::lock(&self.origin, self.token);
            return Err(vault::LOCKED.into());
        }
        reply(raw, None)
    }

    /// Compares the key with the account's record now and then. A key that is no
    /// longer the account's would write text that no device can read.
    async fn check(&self, session: &Session) -> Result<(), String> {
        if !session.needs_check() {
            return Ok(());
        }
        let record = read_record(&self.client, &self.origin, self.token).await?;
        if session.is_current(record.as_ref()) {
            return Ok(());
        }
        vault::lock(&self.origin, self.token);
        Err(vault::LOCKED.into())
    }

    /// An older server would keep a value under another time than its stamp, and
    /// its apps could not read it.
    async fn check_server(&self, session: &Session, method: &Method) -> Result<(), String> {
        if *method == Method::GET || session.reads_v2() {
            return Ok(());
        }
        let health = self.raw(self.request(Method::GET, "/health")).await?;
        if health
            .get("version")
            .and_then(Value::as_str)
            .and_then(release)
            .is_some_and(|version| version < OLDEST_SERVER)
        {
            return Err(OLD_SERVER.into());
        }
        session.learn_reads_v2();
        Ok(())
    }

    /// Sends what `build` makes for the time of writing. The server takes that time
    /// as the change's own, so it may ask for the values to be sealed again: once.
    async fn transmit_stamped(
        &self,
        build: impl Fn(u64) -> Result<Request, String>,
    ) -> Result<Raw, String> {
        let stamp = now();
        let raw = self.transmit(build(stamp)?).await?;
        match another_stamp(&raw) {
            Some(stamp) => self.transmit(build(stamp)?).await,
            None => Ok(raw),
        }
    }

    async fn send_sealed(
        &self,
        session: &Session,
        request: Request,
        path: &[&str],
        reading: Reading,
    ) -> Result<Reply, String> {
        let request = match vault::route(request.method(), path) {
            Route::Clear => request,
            Route::ClearWithout(entity) => {
                if sealed::has_content(entity, &body_of(&request)?) {
                    return Err(REFUSED.into());
                }
                request
            }
            Route::ReadByServer if reading == Reading::Agreed => request,
            Route::ReadByServer | Route::Unknown => return Err(REFUSED.into()),
            Route::HabitLog => {
                let body = body_of(&request)?;
                if body
                    .get("note")
                    .is_some_and(|note| !note.is_null() && note != "")
                {
                    return Err(
                        "OpenTodo does not take an encrypted note on a habit's day from \
                         other apps yet. Write it in OpenTodo."
                            .into(),
                    );
                }
                request
            }
            Route::Sync => {
                if !favourites::only_favourites(body_of(&request)?.get("ops")) {
                    return Err(REFUSED.into());
                }
                request
            }
            Route::Create(entity) => return self.create(session, request, entity).await,
            Route::Change(entity, id) => {
                let body = body_of(&request)?;
                if !sealed::has_content(entity, &body) || !self.is_own(session, entity, id).await? {
                    request
                } else {
                    let raw = self
                        .transmit_stamped(|stamp| {
                            let mut body = body.clone();
                            sealed::seal(&session.key, stamp, entity, id, &mut body)?;
                            Ok(with_body(copy_of(&request)?, body))
                        })
                        .await?;
                    if refuses_field(&body, &raw) {
                        return Err(TYPED_FIELD.into());
                    }
                    return reply(raw, Some(session));
                }
            }
            Route::Comment(task) => {
                if self.is_own(session, "task", task).await? {
                    return self.create_child(session, request, "comment").await;
                }
                request
            }
            Route::Time => {
                let body = body_of(&request)?;
                let task = body
                    .get("taskId")
                    .and_then(Value::as_str)
                    .ok_or("The task identifier is invalid.")?;
                if sealed::has_content("time_entry", &body)
                    && self.is_own(session, "task", task).await?
                {
                    return self.create_child(session, request, "time_entry").await;
                }
                request
            }
            Route::Append(entity, id) => {
                if self.is_own(session, entity, id).await? {
                    let body = body_of(&request)?;
                    let text = |name: &str| body.get(name).and_then(Value::as_str);
                    let (Some(line), Some(text)) = (text("id"), text("text")) else {
                        return Err(REFUSED.into());
                    };
                    let place = format!("appends.{line}");
                    let raw = self
                        .transmit_stamped(|stamp| {
                            let sealed =
                                sealed::seal_text(&session.key, stamp, entity, id, &place, text)?;
                            let mut body = body.clone();
                            body.insert("text".into(), sealed.into());
                            Ok(with_body(copy_of(&request)?, body))
                        })
                        .await?;
                    return reply(raw, Some(session));
                } else {
                    request
                }
            }
            Route::ToTask(note) => return self.to_task(session, request, note).await,
            Route::Split(task) => return self.split(session, request, task).await,
            Route::Attach(entity, id) => {
                if self.is_own(session, entity, id).await? {
                    return Err(NO_FILES.into());
                }
                request
            }
        };
        reply(self.transmit(request).await?, Some(session))
    }

    /// Whether a row is the account's own, and so encrypted. What others can read, in
    /// a shared project, is in plain text for everyone in it.
    async fn is_own(&self, session: &Session, entity: &str, id: &str) -> Result<bool, String> {
        let task;
        let (entity, id) = match entity {
            "label" | "objective" => return Ok(true),
            "project" => return self.is_own_project(session, id).await,
            "comment" | "time_entry" => {
                task = session.task_of(id).ok_or(UNLISTED)?;
                ("task", task.as_str())
            }
            _ => (entity, id),
        };
        let row = self.row(entity, id).await?;
        self.is_own_row(session, entity, &row).await
    }

    async fn is_own_row(
        &self,
        session: &Session,
        entity: &str,
        row: &Value,
    ) -> Result<bool, String> {
        if sealed::holds_sealed(entity, &session.key, row) {
            return Ok(true);
        }
        match row.get("project_id").and_then(Value::as_str) {
            Some(project) => self.is_own_project(session, project).await,
            None => Ok(true),
        }
    }

    async fn is_own_project(&self, session: &Session, id: &str) -> Result<bool, String> {
        match session.known_project(id) {
            Some(own) => Ok(own),
            None => Ok(session.learn_project(&self.row("project", id).await?)),
        }
    }

    /// Creates a row without its texts, then writes them sealed for the identifier
    /// the server gave it, as OpenTodo's own command line does. A repeat with the
    /// same idempotency key finds the row and finishes it.
    async fn create(
        &self,
        session: &Session,
        request: Request,
        entity: &str,
    ) -> Result<Reply, String> {
        let mut body = body_of(&request)?;
        if !sealed::has_content(entity, &body) {
            return reply(self.transmit(request).await?, Some(session));
        }
        let project = body.get("project_id").and_then(Value::as_str);
        let shared = match (entity, project) {
            ("task" | "note" | "section", Some(project)) => {
                !self.is_own_project(session, project).await?
            }
            _ => false,
        };
        if shared {
            return reply(self.transmit(request).await?, Some(session));
        }
        let texts = vault::take_texts(entity, &mut body);
        if let Some(name) = match entity {
            "project" | "label" | "section" => Some("name"),
            "objective" => Some("title"),
            _ => None,
        } {
            body.insert(name.into(), PLACEHOLDER.into());
        }
        let raw = self.transmit(with_body(request, body)).await?;
        if !raw.status.is_success() {
            return reply(raw, None);
        }
        let row = parsed(&raw.body)?;
        // The server may have filed it elsewhere than asked.
        let own = matches!(entity, "project" | "label" | "objective")
            || self.is_own_row(session, entity, &row).await?;
        self.finish(session, entity, &row, |stamp, id| {
            let mut texts = texts.clone();
            if own {
                sealed::seal(&session.key, stamp, entity, id, &mut texts)?;
            }
            Ok(texts)
        })
        .await
        .map_err(|error| format!("It was created, but its text was not saved: {error} Try again."))
    }

    /// Writes the texts of a row just created, which `seal` makes for a time of
    /// writing and the row's identifier.
    async fn finish(
        &self,
        session: &Session,
        entity: &str,
        row: &Value,
        seal: impl Fn(u64, &str) -> Result<Map<String, Value>, String>,
    ) -> Result<Reply, String> {
        let id = row
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| opentodo_api::valid_path_id(id))
            .ok_or("OpenTodo returned an invalid identifier.")?;
        let path = format!("/{}/{id}", collection(entity));
        let mut typed = Map::new();
        let raw = self
            .transmit_stamped(|stamp| {
                self.request(Method::PATCH, &path)
                    .json(&seal(stamp, id)?)
                    .build()
                    .map_err(|_| "Could not prepare the request.".into())
            })
            .await?;
        if raw.status.is_success() {
            return reply(raw, Some(session));
        }
        if raw.status == StatusCode::BAD_REQUEST {
            typed = seal(now(), id)?;
        }
        if refuses_field(&typed, &raw) {
            return Err(TYPED_FIELD.into());
        }
        Err(opentodo_api::describe_api_error(
            raw.status, &raw.body, self.token,
        ))
    }

    /// The same for a comment or a time entry, which the server does not recognise
    /// when it is sent again: one that cannot be finished is removed.
    async fn create_child(
        &self,
        session: &Session,
        request: Request,
        entity: &str,
    ) -> Result<Reply, String> {
        let mut body = body_of(&request)?;
        let texts = vault::take_texts(entity, &mut body);
        // Sealed once before anything is sent, so that a text too long creates nothing.
        sealed::seal(&session.key, now(), entity, "check", &mut texts.clone())?;
        if entity == "comment" {
            body.insert("body".into(), PLACEHOLDER.into());
        }
        let raw = self.transmit(with_body(request, body)).await?;
        if !raw.status.is_success() {
            return reply(raw, None);
        }
        let row = parsed(&raw.body)?;
        let finished = self
            .finish(session, entity, &row, |stamp, id| {
                let mut texts = texts.clone();
                sealed::seal(&session.key, stamp, entity, id, &mut texts)?;
                Ok(texts)
            })
            .await;
        if finished.is_err() {
            let id = row.get("id").and_then(Value::as_str).unwrap_or_default();
            if opentodo_api::valid_path_id(id) {
                let path = format!("/{}/{id}", collection(entity));
                let _ = self.raw(self.request(Method::DELETE, &path)).await;
            }
        }
        finished
    }

    /// The server moves a note's text into a task, which it can only do here with the
    /// text sealed again for that task.
    async fn to_task(
        &self,
        session: &Session,
        request: Request,
        note: &str,
    ) -> Result<Reply, String> {
        let body = body_of(&request)?;
        let row = self.row("note", note).await?;
        refuse_waiting(&row)?;
        let task = body
            .get("task_id")
            .and_then(Value::as_str)
            .ok_or("The note identifier is invalid.")?;
        let own = self.is_own_row(session, "note", &row).await?;
        let raw = self
            .transmit_stamped(|stamp| {
                let mut texts = if own {
                    sealed::reseal(&session.key, stamp, "note", &row, "task", task)?
                } else {
                    vault::take_texts("note", &mut row.as_object().cloned().unwrap_or_default())
                };
                for name in ["title", "description"] {
                    texts.entry(name).or_insert_with(|| "".into());
                }
                let mut body = body.clone();
                body.extend(texts);
                Ok(with_body(copy_of(&request)?, body))
            })
            .await?;
        reply(raw, Some(session))
    }

    /// The server starts the new series without the texts it cannot seal for it.
    async fn split(
        &self,
        session: &Session,
        request: Request,
        task: &str,
    ) -> Result<Reply, String> {
        let body = body_of(&request)?;
        let changes = body.get("changes").and_then(Value::as_object);
        if changes.is_some_and(|changes| sealed::has_content("task", changes)) {
            return Err(REFUSED.into());
        }
        let row = self.row("task", task).await?;
        if !self.is_own_row(session, "task", &row).await? {
            return reply(self.transmit(request).await?, Some(session));
        }
        refuse_waiting(&row)?;
        // Values of some fields cannot be written encrypted, and would be lost.
        let fields = row.get("fields").and_then(Value::as_object);
        if fields.is_some_and(|fields| {
            fields
                .values()
                .any(|value| value.as_str().is_some_and(is_envelope))
        }) {
            return Err(
                "This task has encrypted custom fields. Change its later dates in OpenTodo.".into(),
            );
        }
        // Opened before anything is written: the series cannot be joined again.
        let texts = sealed::reseal(&session.key, now(), "task", &row, "task", "check")?;
        let raw = self.transmit(request).await?;
        if !raw.status.is_success() {
            return reply(raw, None);
        }
        let new = parsed(&raw.body)?;
        if texts.is_empty() {
            return reply(raw, Some(session));
        }
        self.finish(session, "task", &new, |stamp, id| {
            sealed::reseal(&session.key, stamp, "task", &row, "task", id)
        })
        .await
        .map_err(|error| {
            format!("The dates were changed, but the text of the new series was not saved: {error}")
        })
    }
}

/// Whether the server refused a request for an encrypted custom field in it.
fn refuses_field(body: &Map<String, Value>, raw: &Raw) -> bool {
    raw.status == StatusCode::BAD_REQUEST
        && error_of(raw)["code"] != "clock_skew"
        && body
            .get("fields")
            .and_then(Value::as_object)
            .is_some_and(|fields| {
                fields
                    .values()
                    .any(|value| value.as_str().is_some_and(|text| !text.is_empty()))
            })
}

fn error_of(raw: &Raw) -> Value {
    serde_json::from_slice::<Value>(&raw.body)
        .map(|mut body| body["error"].take())
        .unwrap_or_default()
}

/// The time the server asks the values to be sealed for again: after the one that
/// is there, or its own when this computer's clock is ahead of it.
fn another_stamp(raw: &Raw) -> Option<u64> {
    if raw.status.is_success() {
        return None;
    }
    let error = error_of(raw);
    match error["code"].as_str()? {
        "stale_ciphertext" => Some(now().max(error["currentTs"].as_u64()?.saturating_add(1))),
        "clock_skew" => error["serverTime"].as_u64(),
        _ => None,
    }
}

/// Unix time in milliseconds; 0, which no value can be sealed for, before 1970.
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|since| u64::try_from(since.as_millis()).ok())
        .unwrap_or_default()
}

/// The major and minor numbers of a version, when it has them.
fn release(version: &str) -> Option<(u32, u32)> {
    let mut parts = version.trim_start_matches('v').split(['.', '-', '+']);
    Some((parts.next()?.parse().ok()?, parts.next()?.parse().ok()?))
}

fn copy_of(request: &Request) -> Result<Request, String> {
    request
        .try_clone()
        .ok_or_else(|| "Could not prepare the request.".into())
}

/// Lines added from elsewhere are sealed for the row they wait in.
fn refuse_waiting(row: &Value) -> Result<(), String> {
    let waiting = row.get("appends").and_then(Value::as_array);
    if waiting.is_some_and(|lines| !lines.is_empty()) {
        return Err("Some lines are waiting to be merged here. Open it in OpenTodo first.".into());
    }
    Ok(())
}

/// The account's wrapped keys, or `None` when it is not encrypted.
pub async fn read_record(
    client: &Client,
    origin: &str,
    token: &str,
) -> Result<Option<Record>, String> {
    let request = client
        .get(format!("{origin}/api/v1/encryption/keys"))
        .bearer_auth(token)
        .build()
        .map_err(|_| "Could not prepare the request.")?;
    let raw = opentodo_api::transmit(client, request, token, 64 * 1024).await?;
    if raw.status == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !raw.status.is_success() {
        return Err(opentodo_api::describe_api_error(
            raw.status, &raw.body, token,
        ));
    }
    let record = parsed(&raw.body)?;
    serde_json::from_value(record.get("keys").cloned().unwrap_or(json!(null)))
        .map(Some)
        .map_err(|_| "The server sent an encryption key record that Buddy does not accept.".into())
}

#[cfg(test)]
mod tests {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        sync::{Arc, Mutex},
    };

    use opentodo_core::e2ee::stamp_of;

    use super::*;

    type Asked = Arc<Mutex<Vec<(String, Value)>>>;

    /// A server on this computer that answers each "METHOD /path" with a status and a
    /// body, and keeps what it was asked.
    fn server(answers: &[(&str, u16, Value)]) -> (String, Asked) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let answers: Vec<(String, u16, String)> = answers
            .iter()
            .map(|(route, status, body)| ((*route).to_owned(), *status, body.to_string()))
            .collect();
        // A route listed again answers the next time it is asked.
        let mut answers = answers;
        let asked = Asked::default();
        let kept = asked.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = BufReader::new(stream.unwrap());
                let mut line = String::new();
                stream.read_line(&mut line).unwrap();
                let route = line.rsplit_once(' ').unwrap().0.replace("/api/v1", "");
                let mut length = 0;
                loop {
                    line.clear();
                    stream.read_line(&mut line).unwrap();
                    let header = line.trim().to_lowercase();
                    if header.is_empty() {
                        break;
                    }
                    if let Some(value) = header.strip_prefix("content-length:") {
                        length = value.trim().parse().unwrap();
                    }
                }
                let mut body = vec![0; length];
                stream.read_exact(&mut body).unwrap();
                let found = answers.iter().position(|(known, ..)| *known == route);
                let (status, answer) = match found {
                    Some(at) if answers[at + 1..].iter().any(|(known, ..)| *known == route) => {
                        let (_, status, body) = answers.remove(at);
                        (status, body)
                    }
                    Some(at) => (answers[at].1, answers[at].2.clone()),
                    None => (404, "{}".to_owned()),
                };
                let body = serde_json::from_slice(&body).unwrap_or(Value::Null);
                kept.lock().unwrap().push((route, body));
                write!(
                    stream.get_mut(),
                    "HTTP/1.1 {status} -\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{answer}",
                    answer.len()
                )
                .unwrap();
            }
        });
        (origin, asked)
    }

    fn session() -> Session {
        let key = format!("42:{}", "A".repeat(43));
        Session::new(vault::Unlocked::from_text(&key).unwrap())
    }

    async fn send(
        origin: &str,
        session: &Session,
        method: Method,
        path: &str,
        body: Value,
    ) -> Result<Reply, String> {
        let client = Client::new();
        let request = client
            .request(method, format!("{origin}/api/v1/{path}"))
            .json(&body)
            .build()
            .unwrap();
        let call = Call {
            client,
            origin: origin.to_owned(),
            token: "ot_test",
            max_bytes: MAX_ROW_BYTES,
        };
        let path: Vec<&str> = path.split('/').collect();
        call.send_sealed(session, request, &path, Reading::Refused)
            .await
    }

    async fn deliver_plain(origin: &str, method: Method, path: &str) -> Result<Reply, String> {
        let request = Client::new()
            .request(method, format!("{origin}/api/v1/{path}"))
            .json(&json!({ "title": "Dentist" }));
        deliver(request, "ot_test", MAX_ROW_BYTES, Reading::Refused).await
    }

    /// One test, because the account in use is one for the whole process.
    #[tokio::test]
    async fn an_account_encrypted_since_is_noticed_before_a_write() {
        const KEYS: &str = "GET /encryption/keys";
        let record = json!({ "keys": { "kdf": 1, "salt": "", "iterations": 600_000,
            "wrappedByPassphrase": "", "wrappedByRecovery": "", "createdAt": 1 } });
        let task = json!({ "id": "t1" });
        let routes = |asked: &Asked| -> Vec<String> {
            let asked = asked.lock().unwrap();
            asked.iter().map(|(route, _)| route.clone()).collect()
        };

        // Encryption was turned on while Buddy was closed: nothing is written.
        let (origin, asked) = server(&[(KEYS, 200, record), ("POST /tasks", 201, task.clone())]);
        vault::enter(&origin, "ot_test", false, None);
        let sent = deliver_plain(&origin, Method::POST, "tasks").await;
        assert_eq!(sent.err().as_deref(), Some(vault::LOCKED));
        assert!(vault::is_locked());
        assert_eq!(routes(&asked), [KEYS]);

        // Still without encryption: asked once, not before every request.
        let (origin, asked) = server(&[(KEYS, 404, json!({})), ("POST /tasks", 201, task.clone())]);
        vault::enter(&origin, "ot_test", false, None);
        for _ in 0..2 {
            deliver_plain(&origin, Method::POST, "tasks").await.unwrap();
        }
        assert_eq!(routes(&asked), [KEYS, "POST /tasks", "POST /tasks"]);

        // No answer: a read goes on, a write does not.
        let (origin, asked) = server(&[
            (KEYS, 500, json!({})),
            ("GET /tasks/t1", 200, task.clone()),
            ("POST /tasks", 201, task),
        ]);
        vault::enter(&origin, "ot_test", false, None);
        deliver_plain(&origin, Method::GET, "tasks/t1")
            .await
            .unwrap();
        assert!(deliver_plain(&origin, Method::POST, "tasks").await.is_err());
        assert!(!vault::is_locked());
        assert_eq!(routes(&asked), [KEYS, "GET /tasks/t1", KEYS]);
        vault::leave();
    }

    #[tokio::test]
    async fn the_sync_protocol_carries_favourites_and_no_text() {
        let (origin, asked) = server(&[("POST /sync", 200, json!({ "applied": 1 }))]);
        let ops = |entity: &str, field: &str, value: &str| json!({ "device": "buddy:1", "ops": [{ "entity": entity, "field": field, "value": value }] });
        let list = ops("user_prefs", "favourites", "label:call");
        let sent = send(&origin, &session(), Method::POST, "sync", list.clone()).await;
        assert_eq!(sent.unwrap().value["applied"], 1);
        let title = ops("task", "title", "Dentist");
        assert!(send(&origin, &session(), Method::POST, "sync", title)
            .await
            .is_err());
        assert_eq!(*asked.lock().unwrap(), [("POST /sync".to_owned(), list)]);
    }

    #[tokio::test]
    async fn a_new_task_is_filed_without_its_title_and_then_given_a_sealed_one() {
        let (origin, asked) = server(&[
            ("POST /tasks", 200, json!({ "id": "t1", "priority": 1 })),
            ("PATCH /tasks/t1", 200, json!({ "id": "t1" })),
        ]);
        let session = session();
        let body = json!({ "title": "Dentist", "description": "At nine", "priority": 1 });
        send(&origin, &session, Method::POST, "tasks", body)
            .await
            .unwrap();
        let asked = asked.lock().unwrap();
        assert_eq!(asked[0], ("POST /tasks".into(), json!({ "priority": 1 })));
        assert_eq!((asked.len(), asked[1].0.as_str()), (2, "PATCH /tasks/t1"));
        for (field, text) in [("title", "Dentist"), ("description", "At nine")] {
            let sealed = asked[1].1[field].as_str().unwrap();
            assert_eq!(
                session.key.open("task", "t1", field, sealed).unwrap(),
                text,
                "{field}"
            );
        }
    }

    #[tokio::test]
    async fn a_name_the_server_requires_is_a_placeholder_first() {
        let (origin, asked) = server(&[
            ("POST /labels", 200, json!({ "id": "l1" })),
            ("PATCH /labels/l1", 200, json!({ "id": "l1" })),
        ]);
        let body = json!({ "name": "Errand" });
        send(&origin, &session(), Method::POST, "labels", body)
            .await
            .unwrap();
        let asked = asked.lock().unwrap();
        assert_eq!(asked[0].1, json!({ "name": PLACEHOLDER }));
        // Readable text here would be encrypted, and written again, by the web app.
        assert!(is_envelope(PLACEHOLDER));
        assert_eq!(stamp_of(PLACEHOLDER), Some(1));
        let key = &session().key;
        assert!(key.open("label", "l1", "name", PLACEHOLDER).is_err());
        let sealed = asked[1].1["name"].as_str().unwrap();
        assert_eq!(key.open("label", "l1", "name", sealed).unwrap(), "Errand");
    }

    #[tokio::test]
    async fn a_shared_project_stays_readable_for_the_others_in_it() {
        let (origin, asked) = server(&[
            (
                "GET /projects/p1",
                200,
                json!({ "id": "p1", "name": "Trip", "role": "editor" }),
            ),
            (
                "POST /tasks",
                200,
                json!({ "id": "t1", "title": "Tickets" }),
            ),
        ]);
        let body = json!({ "title": "Tickets", "project_id": "p1" });
        send(&origin, &session(), Method::POST, "tasks", body.clone())
            .await
            .unwrap();
        let asked = asked.lock().unwrap();
        assert_eq!((asked.len(), &asked[1].1), (2, &body));
    }

    #[tokio::test]
    async fn nothing_is_sent_when_it_cannot_be_encrypted() {
        let (origin, asked) = server(&[("GET /tasks/t1", 200, json!({ "id": "t1" }))]);
        let session = session();
        for (method, path) in [
            (Method::POST, "quick-add/parse"),
            (Method::POST, "voice/transcribe"),
            (Method::POST, "something/new"),
            (Method::PATCH, "views/v1"),
        ] {
            let body = json!({ "line": "Dentist tomorrow" });
            let sent = send(&origin, &session, method, path, body).await;
            assert_eq!(sent.err().as_deref(), Some(REFUSED), "{path}");
        }
        assert!(asked.lock().unwrap().is_empty());
        let body = json!({ "url": "https://example.com/private" });
        let sent = send(
            &origin,
            &session,
            Method::POST,
            "tasks/t1/attachments",
            body,
        )
        .await;
        assert_eq!(sent.err().as_deref(), Some(NO_FILES));
        assert_eq!(asked.lock().unwrap().len(), 1, "only the task was read");
    }

    #[tokio::test]
    async fn a_comment_that_cannot_be_finished_is_removed() {
        let (origin, asked) = server(&[
            ("GET /tasks/t1", 200, json!({ "id": "t1" })),
            ("POST /tasks/t1/comments", 200, json!({ "id": "c1" })),
            ("PATCH /comments/c1", 500, json!({})),
            ("DELETE /comments/c1", 200, json!({})),
        ]);
        let body = json!({ "body": "Bring the card" });
        let path = "tasks/t1/comments";
        assert!(send(&origin, &session(), Method::POST, path, body)
            .await
            .is_err());
        let asked = asked.lock().unwrap();
        assert_eq!(asked[1].1, json!({ "body": PLACEHOLDER }));
        assert!(is_envelope(asked[2].1["body"].as_str().unwrap()));
        assert_eq!(asked[3].0, "DELETE /comments/c1");
        assert!(!format!("{asked:?}").contains("Bring"));
    }

    #[tokio::test]
    async fn a_value_the_server_finds_old_is_sealed_again_for_later() {
        let current = now() + 60_000;
        let stale = json!({ "error": { "code": "stale_ciphertext", "currentTs": current } });
        let (origin, asked) = server(&[
            ("GET /tasks/t1", 200, json!({ "id": "t1" })),
            ("PATCH /tasks/t1", 409, stale),
            ("PATCH /tasks/t1", 200, json!({ "id": "t1" })),
        ]);
        let session = session();
        let body = json!({ "title": "Dentist" });
        send(&origin, &session, Method::PATCH, "tasks/t1", body)
            .await
            .unwrap();
        let asked = asked.lock().unwrap();
        let sealed = asked[2].1["title"].as_str().unwrap();
        assert_eq!(stamp_of(sealed), Some(current + 1));
        assert_eq!(
            session.key.open("task", "t1", "title", sealed).unwrap(),
            "Dentist"
        );
    }

    #[tokio::test]
    async fn a_clock_ahead_of_the_server_takes_its_time_once() {
        let skew = json!({ "error": { "code": "clock_skew", "serverTime": 1000 } });
        let (origin, asked) = server(&[
            ("GET /notes/n1", 200, json!({ "id": "n1" })),
            ("POST /notes/n1/append", 400, skew),
        ]);
        let body = json!({ "id": "a1", "text": "More" });
        let sent = send(&origin, &session(), Method::POST, "notes/n1/append", body).await;
        assert_eq!(sent.unwrap().status, StatusCode::BAD_REQUEST);
        let asked = asked.lock().unwrap();
        assert_eq!(asked.len(), 3, "read, sent, and sent once more");
        assert_eq!(stamp_of(asked[2].1["text"].as_str().unwrap()), Some(1000));
    }

    #[tokio::test]
    async fn an_old_server_is_read_but_not_written_to() {
        let (origin, asked) = server(&[("GET /health", 200, json!({ "version": "1.12.4" }))]);
        let call = Call {
            client: Client::new(),
            origin,
            token: "ot_test",
            max_bytes: MAX_ROW_BYTES,
        };
        let session = session();
        call.check_server(&session, &Method::GET).await.unwrap();
        assert!(asked.lock().unwrap().is_empty());
        let written = call.check_server(&session, &Method::PATCH).await;
        assert_eq!(written.err().as_deref(), Some(OLD_SERVER));
        assert_eq!(release("v1.13.0"), Some(OLDEST_SERVER));
        assert_eq!(release("dev"), None);
    }
}
