//! The text of an end-to-end encrypted account inside the JSON of OpenTodo's API:
//! which fields hold it, opening the ones an answer carries, and sealing the ones
//! a request writes. Dates, order, priorities, and identifiers are not encrypted.
//!
//! Nothing here talks to a server; `vault` holds the key and decides what a
//! request may carry.

use opentodo_core::e2ee::{is_envelope, AccountKey};
use serde_json::{Map, Value};

/// Shown for a value this key does not open: damaged, or written with another key.
pub const UNREADABLE: &str = "[Cannot decrypt]";

/// The fields OpenTodo's clients encrypt, by entity (`docs/e2ee.md` of OpenTodo).
/// `fields.<id>` and `appends.<id>` are handled where they occur.
const CONTENT: &[(&str, &[&str])] = &[
    (
        "task",
        &[
            "title",
            "description",
            "waiting_on",
            "ical_extra",
            "notes_doc",
            "habit_tiny",
            "habit_anchor",
            "habit_unit",
            "origin",
            "location",
            "billing_text",
            "requester",
        ],
    ),
    ("project", &["name", "description", "notes_doc"]),
    ("note", &["title", "description", "notes_doc"]),
    ("section", &["name"]),
    ("label", &["name"]),
    ("objective", &["title"]),
    ("comment", &["body"]),
    ("time_entry", &["note"]),
    ("field", &["name", "options", "default_value"]),
    ("view", &["name", "query"]),
    ("attachment", &["name", "mime", "url"]),
];

/// Objects that are encrypted as one JSON text.
const OBJECTS: &[&str] = &["origin", "location", "requester"];

pub fn content_fields(entity: &str) -> &'static [&'static str] {
    CONTENT
        .iter()
        .find(|(name, _)| *name == entity)
        .map_or(&[], |(_, fields)| fields)
}

/// Whether writing `body` to an entity would write text.
pub fn has_content(entity: &str, body: &Map<String, Value>) -> bool {
    let text = |value: &Value| !matches!(value, Value::Null) && value != "";
    content_fields(entity)
        .iter()
        .any(|field| body.get(*field).is_some_and(text))
        || (entity == "task"
            && body
                .get("fields")
                .and_then(Value::as_object)
                .is_some_and(|fields| {
                    fields
                        .values()
                        .any(|value| value.is_string() && value != "")
                }))
}

/// What opening an answer found out besides the text.
#[derive(Debug, Default, PartialEq)]
pub struct Found {
    /// A value did not open.
    pub unreadable: bool,
    /// The project rows of the answer: their id, and whether they are the account's own.
    pub projects: Vec<(String, bool)>,
    /// Comments and time entries, with the task each belongs to.
    pub children: Vec<(String, String)>,
    /// Copied attachments, with the attachment whose stored file they show.
    pub files: Vec<(String, String)>,
}

/// Replaces every encrypted value of an answer with its text.
pub fn open(key: &AccountKey, answer: &mut Value) -> Found {
    let mut found = Found::default();
    // Read first: whether a project is the account's own shows in its ciphertext.
    for project in rows(answer, "projects") {
        if let Some(id) = text(project, "id") {
            found
                .projects
                .push((id.to_owned(), own_project(key, project)));
        }
    }
    walk(key, answer, None, &mut found);
    if let Some(tasks) = answer.get_mut("tasks").and_then(Value::as_array_mut) {
        name_records(tasks);
    }
    found
}

fn rows<'a>(answer: &'a Value, name: &str) -> impl Iterator<Item = &'a Value> {
    answer
        .get(name)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

fn text<'a>(row: &'a Value, name: &str) -> Option<&'a str> {
    row.get(name).and_then(Value::as_str)
}

/// The projects others can read stay in plain text, and only they carry `role`,
/// which the server alone decides. A project holding text sealed with this key is
/// the account's own whatever the server says of it, so that a changed answer
/// cannot make Buddy write plain text into it.
pub fn own_project(key: &AccountKey, project: &Value) -> bool {
    project.get("role").is_none_or(Value::is_null) || holds_sealed("project", key, project)
}

/// Whether a row has a value that this key opens.
pub fn holds_sealed(entity: &str, key: &AccountKey, row: &Value) -> bool {
    let Some(id) = text(row, "id") else {
        return false;
    };
    content_fields(entity).iter().any(|field| {
        text(row, field)
            .is_some_and(|value| is_envelope(value) && key.open(entity, id, field, value).is_ok())
    })
}

/// The identifiers a row carries, which name the places its values belong to.
struct Ids {
    own: Option<String>,
    task: Option<String>,
    project: Option<String>,
    file: Option<String>,
}

impl Ids {
    fn of(row: &Map<String, Value>) -> Self {
        let id = |names: [&str; 2]| {
            names
                .iter()
                .find_map(|name| row.get(*name).and_then(Value::as_str))
                .map(str::to_owned)
        };
        Self {
            own: id(["id", "id"]),
            task: id(["taskId", "task_id"]),
            project: id(["projectId", "project_id"]),
            file: id(["file_id", "file_id"]),
        }
    }
}

/// The places a value under this name can belong to. A value opens only in the
/// place it was sealed for, so trying more than one cannot confuse them.
fn places<'a>(name: &'a str, ids: &'a Ids) -> Vec<(&'static str, &'a str, &'a str)> {
    let mut places = Vec::new();
    for (entity, _) in CONTENT.iter().filter(|(_, all)| all.contains(&name)) {
        places.extend(ids.own.iter().map(|id| (*entity, id.as_str(), name)));
        // A copy shows the file, and may keep the texts, of the original.
        if *entity == "attachment" {
            places.extend(ids.file.iter().map(|id| (*entity, id.as_str(), name)));
        }
    }
    match name {
        "taskTitle" => places.extend(ids.task.iter().map(|id| ("task", id.as_str(), "title"))),
        "projectName" => {
            places.extend(
                ids.project
                    .iter()
                    .map(|id| ("project", id.as_str(), "name")),
            );
        }
        _ => {}
    }
    places
}

fn walk(key: &AccountKey, value: &mut Value, about: Option<(&str, &str)>, found: &mut Found) {
    let row = match value {
        Value::Array(items) => {
            for item in items {
                walk(key, item, about, found);
            }
            return;
        }
        Value::Object(row) => row,
        _ => return,
    };
    let owned = |name: &str| row.get(name).and_then(Value::as_str).map(str::to_owned);
    let ids = Ids::of(row);
    let id = &ids.own;
    if let (Some(id), Some(task)) = (id, &ids.task) {
        found.children.push((id.clone(), task.clone()));
    }
    if let (Some(id), Some(file)) = (id, &ids.file) {
        found.files.push((id.clone(), file.clone()));
    }
    // A history and an activity event name what their changes are about.
    let entity = owned("entity");
    let subject = owned("entityId").or_else(|| id.clone());
    let about = match (&entity, &subject) {
        (Some(entity), Some(subject)) => Some((entity.as_str(), subject.as_str())),
        _ => about,
    };
    let changed = owned("field");
    for (name, value) in row.iter_mut() {
        // The formatted text belongs to the OpenTodo apps; Buddy reads `description`.
        if name == "notes_doc" {
            continue;
        }
        if value.as_str().is_some_and(is_envelope) {
            let sealed = value.as_str().unwrap_or_default();
            let field = changed
                .as_deref()
                .filter(|_| matches!(name.as_str(), "from" | "to"));
            let opened = match (field, about) {
                (Some(field), Some((entity, id))) => key.open(entity, id, field, sealed).ok(),
                _ => places(name, &ids)
                    .into_iter()
                    .find_map(|(entity, id, field)| key.open(entity, id, field, sealed).ok()),
            };
            *value = shown(field.unwrap_or(name), opened, found);
            continue;
        }
        match (name.as_str(), id) {
            ("fields", Some(id)) if value.is_object() => {
                for (field, value) in value.as_object_mut().into_iter().flatten() {
                    if let Some(sealed) = value.as_str().filter(|text| is_envelope(text)) {
                        let place = format!("fields.{field}");
                        *value = shown(&place, key.open("task", id, &place, sealed).ok(), found);
                    }
                }
            }
            ("appends", Some(id)) if value.is_array() => {
                for line in value.as_array_mut().into_iter().flatten() {
                    let place = format!("appends.{}", text(line, "id").unwrap_or_default());
                    let Some(sealed) = text(line, "text").filter(|text| is_envelope(text)) else {
                        continue;
                    };
                    let opened = ["note", "task"]
                        .into_iter()
                        .find_map(|entity| key.open(entity, id, &place, sealed).ok());
                    line["text"] = shown("text", opened, found);
                }
            }
            _ => walk(key, value, about, found),
        }
    }
}

fn shown(field: &str, opened: Option<String>, found: &mut Found) -> Value {
    let object = OBJECTS.contains(&field);
    match opened {
        Some(text) if object => serde_json::from_str(&text).unwrap_or(Value::Null),
        Some(text) => Value::String(text),
        None => {
            found.unreadable = true;
            if object {
                Value::Null
            } else {
                Value::String(UNREADABLE.into())
            }
        }
    }
}

/// The server cannot write a title into the record of a date it completes, and
/// leaves that to a device. Until one does, the record goes by its series' title.
fn name_records(tasks: &mut [Value]) {
    let nameless = |task: &Value| text(task, "title").unwrap_or_default().is_empty();
    let titles: Vec<(usize, Value)> = tasks
        .iter()
        .enumerate()
        .filter(|(_, task)| nameless(task))
        .filter_map(|(index, task)| {
            let series = text(task, "series_id")?;
            let title = tasks
                .iter()
                .find(|other| text(other, "id") == Some(series))?
                .get("title")?;
            Some((index, title.clone()))
        })
        .collect();
    for (index, title) in titles {
        tasks[index]["title"] = title;
    }
}

/// Encrypts the texts of a body for the one row they are written to.
pub fn seal(
    key: &AccountKey,
    stamp: u64,
    entity: &str,
    id: &str,
    body: &mut Map<String, Value>,
) -> Result<(), String> {
    for field in content_fields(entity) {
        if let Some(value) = body.get_mut(*field) {
            seal_value(key, stamp, entity, id, field, value)?;
        }
    }
    if entity == "task" {
        if let Some(fields) = body.get_mut("fields").and_then(Value::as_object_mut) {
            for (field, value) in fields.iter_mut().filter(|(_, value)| value.is_string()) {
                seal_value(key, stamp, entity, id, &format!("fields.{field}"), value)?;
            }
        }
    }
    Ok(())
}

/// An empty value says nothing and stays as it is, which is also how it clears a field.
fn seal_value(
    key: &AccountKey,
    stamp: u64,
    entity: &str,
    id: &str,
    field: &str,
    value: &mut Value,
) -> Result<(), String> {
    let text = match value {
        Value::Null => return Ok(()),
        Value::String(text) if text.is_empty() => return Ok(()),
        Value::String(text) => text.clone(),
        Value::Object(_) if OBJECTS.contains(&field) => value.to_string(),
        _ => return Err("This text cannot be encrypted.".into()),
    };
    *value = Value::String(seal_text(key, stamp, entity, id, field, &text)?);
    Ok(())
}

pub fn seal_text(
    key: &AccountKey,
    stamp: u64,
    entity: &str,
    id: &str,
    field: &str,
    text: &str,
) -> Result<String, String> {
    // Written back, the stand-in would replace a text another device may still read.
    if text.contains(UNREADABLE) {
        return Err(
            "Part of this text could not be decrypted, so it was not saved. Edit it in OpenTodo."
                .into(),
        );
    }
    key.seal(stamp, entity, id, field, text)
        .map_err(|error| error.to_string())
}

/// The texts of a row, sealed again for the row `new_id` of kind `new_entity`.
/// Every one must open: a copy never leaves a text behind silently.
pub fn reseal(
    key: &AccountKey,
    stamp: u64,
    entity: &str,
    row: &Value,
    new_entity: &str,
    new_id: &str,
) -> Result<Map<String, Value>, String> {
    let id = text(row, "id").ok_or("OpenTodo returned an invalid item.")?;
    let mut copy = Map::new();
    for field in content_fields(entity) {
        let Some(mut value) = row.get(*field).cloned() else {
            continue;
        };
        if let Some(sealed) = value.as_str().filter(|text| is_envelope(text)) {
            let text = key.open(entity, id, field, sealed).map_err(|_| {
                "Part of this text could not be decrypted, so it cannot be copied.".to_owned()
            })?;
            value = Value::String(seal_text(key, stamp, new_entity, new_id, field, &text)?);
        } else {
            seal_value(key, stamp, new_entity, new_id, field, &mut value)?;
        }
        if !value.is_null() && value != "" {
            copy.insert((*field).to_owned(), value);
        }
    }
    Ok(copy)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn key() -> AccountKey {
        AccountKey::from_text(&"A".repeat(43)).unwrap()
    }

    fn other_key() -> AccountKey {
        AccountKey::from_text(&format!("B{}", "A".repeat(42))).unwrap()
    }

    fn sealed(entity: &str, id: &str, field: &str, text: &str) -> String {
        key().seal(1, entity, id, field, text).unwrap()
    }

    #[test]
    fn opens_every_place_a_list_of_tasks_holds_text() {
        let mut answer = json!({ "tasks": [{
            "id": "t1",
            "title": sealed("task", "t1", "title", "Dentist"),
            "description": sealed("task", "t1", "description", "At nine"),
            "origin": sealed("task", "t1", "origin", r#"{"kind":"url"}"#),
            "notes_doc": "enc:v1:left-to-the-apps-aaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "priority": 2,
            "fields": { "f1": sealed("task", "t1", "fields.f1", "Blue"), "f2": 3 },
            "appends": [{ "id": "a1", "text": sealed("task", "t1", "appends.a1", "More") }],
        }, { "id": "t2", "title": "Shared, in plain text" }] });
        let found = open(&key(), &mut answer);
        assert!(!found.unreadable);
        let task = &answer["tasks"][0];
        assert_eq!(task["title"], "Dentist");
        assert_eq!(task["description"], "At nine");
        assert_eq!(task["origin"], json!({ "kind": "url" }));
        assert_eq!(task["fields"], json!({ "f1": "Blue", "f2": 3 }));
        assert_eq!(task["appends"][0]["text"], "More");
        assert!(task["notes_doc"].as_str().unwrap().starts_with("enc:"));
        assert_eq!(answer["tasks"][1]["title"], "Shared, in plain text");
    }

    #[test]
    fn opens_names_carried_by_other_rows_and_by_the_history() {
        let title = sealed("task", "t1", "title", "Dentist");
        let mut answer = json!({
            "entry": { "id": "e1", "taskId": "t1", "projectId": "p1", "taskTitle": title,
                       "projectName": sealed("project", "p1", "name", "Health"),
                       "note": sealed("time_entry", "e1", "note", "Waited") },
            "history": { "entity": "task", "id": "t1", "changeSets": [
                { "changes": [{ "field": "title", "from": null, "to": title }] }] },
            "events": [{ "id": "x", "entity": "task", "entityId": "t1", "taskId": "t1",
                "taskTitle": title, "changes": [{ "field": "title", "from": title, "to": "" }] }],
        });
        let found = open(&key(), &mut answer);
        assert!(!found.unreadable);
        assert_eq!(answer["entry"]["taskTitle"], "Dentist");
        assert_eq!(answer["entry"]["projectName"], "Health");
        assert_eq!(answer["entry"]["note"], "Waited");
        assert_eq!(
            answer["history"]["changeSets"][0]["changes"][0]["to"],
            "Dentist"
        );
        assert_eq!(answer["events"][0]["taskTitle"], "Dentist");
        assert_eq!(answer["events"][0]["changes"][0]["from"], "Dentist");
        assert!(found.children.contains(&("e1".into(), "t1".into())));
    }

    #[test]
    fn a_value_moved_to_another_place_does_not_open() {
        let mut answer = json!({ "tasks": [
            { "id": "t2", "title": sealed("task", "t1", "title", "Dentist") },
            { "id": "t1", "description": sealed("task", "t1", "title", "Dentist") },
            { "id": "t1", "origin": sealed("task", "t9", "origin", "{}") },
        ] });
        assert!(open(&key(), &mut answer).unreadable);
        assert_eq!(answer["tasks"][0]["title"], UNREADABLE);
        assert_eq!(answer["tasks"][1]["description"], UNREADABLE);
        assert_eq!(answer["tasks"][2]["origin"], Value::Null);
    }

    #[test]
    fn a_completed_date_goes_by_the_title_of_its_series() {
        let mut answer = json!({ "tasks": [
            { "id": "r1", "series_id": "s1" },
            { "id": "s1", "title": sealed("task", "s1", "title", "Water the plants") },
            { "id": "r2", "series_id": "gone", "title": "" },
        ] });
        open(&key(), &mut answer);
        assert_eq!(answer["tasks"][0]["title"], "Water the plants");
        assert_eq!(answer["tasks"][2]["title"], "");
    }

    #[test]
    fn only_a_project_others_can_read_counts_as_shared() {
        let name = sealed("project", "p1", "name", "Home");
        assert!(own_project(&key(), &json!({ "id": "p1", "name": name })));
        assert!(own_project(
            &key(),
            &json!({ "id": "p1", "name": "Not yet encrypted" })
        ));
        let shared = json!({ "id": "p2", "name": "Team", "role": "editor" });
        assert!(!own_project(&key(), &shared));
        // A role the server adds to the account's own project changes nothing.
        let claimed = json!({ "id": "p1", "name": name, "role": "owner" });
        assert!(own_project(&key(), &claimed));
        assert!(!own_project(&other_key(), &claimed));
    }

    #[test]
    fn seals_texts_and_leaves_the_rest_of_a_body() {
        let mut body = json!({
            "title": "Dentist", "description": "", "waiting_on": null, "priority": 1,
            "origin": { "kind": "url" }, "due": { "date": "2026-12-28" },
            "fields": { "f1": "Blue", "f2": 3, "f3": null },
        });
        let body = body.as_object_mut().unwrap();
        assert!(has_content("task", body));
        seal(&key(), 1, "task", "t1", body).unwrap();
        let written = Value::Object(body.clone()).to_string();
        assert!(!written.contains("Dentist") && !written.contains("Blue"));
        assert!(!written.contains("kind"));
        assert_eq!(body["description"], "");
        assert_eq!(body["due"], json!({ "date": "2026-12-28" }));
        assert_eq!(body["fields"]["f2"], 3);
        let mut read = Value::Object(body.clone());
        read["id"] = "t1".into();
        open(&key(), &mut read);
        assert_eq!(read["title"], "Dentist");
        assert_eq!(read["origin"], json!({ "kind": "url" }));
        assert_eq!(read["fields"]["f1"], "Blue");
    }

    #[test]
    fn knows_a_body_without_text() {
        let content = |entity, body: Value| has_content(entity, body.as_object().unwrap());
        assert!(!content(
            "task",
            json!({ "priority": 1, "description": "", "title": null })
        ));
        assert!(!content(
            "task",
            json!({ "fields": { "f": 2, "g": true, "h": "" } })
        ));
        assert!(content("task", json!({ "fields": { "f": "x" } })));
        assert!(content("label", json!({ "name": "x" })));
        assert!(!content("label", json!({ "color": "#fff" })));
    }

    #[test]
    fn never_writes_the_stand_in_for_an_unreadable_text() {
        let mut body = json!({ "description": format!("Edited {UNREADABLE}") });
        assert!(seal(&key(), 1, "note", "n1", body.as_object_mut().unwrap()).is_err());
    }

    #[test]
    fn copies_texts_to_a_new_row_or_not_at_all() {
        let row = json!({
            "id": "n1",
            "title": sealed("note", "n1", "title", "Plan"),
            "description": "Not yet encrypted",
            "notes_doc": sealed("note", "n1", "notes_doc", "doc"),
        });
        let mut copy = Value::Object(reseal(&key(), 1, "note", &row, "task", "t1").unwrap());
        assert_eq!(
            key().open(
                "task",
                "t1",
                "notes_doc",
                copy["notes_doc"].as_str().unwrap()
            ),
            Ok("doc".into())
        );
        copy["id"] = "t1".into();
        open(&key(), &mut copy);
        assert_eq!(copy["title"], "Plan");
        assert_eq!(copy["description"], "Not yet encrypted");
        assert!(reseal(&other_key(), 1, "note", &row, "task", "t1").is_err());
    }
}
