//! The custom fields of a task: the ones OpenTodo says apply to it, with their
//! values, and writing one value at a time. OpenTodo checks every value against
//! its own definitions; Buddy only passes plain values through.

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

use crate::{account, opentodo_api, task_view, AppState};

const MAX_FIELDS: usize = 60;
const MAX_OPTIONS: usize = 50;
const MAX_DEPTH: usize = 24;
const MAX_TEXT_CHARS: usize = 2000;

#[derive(Debug, PartialEq, Serialize)]
pub struct FieldRow {
    id: String,
    name: String,
    /// `text`, `number`, `date`, `choice`, `choices`, `link`, or `checkbox`. The
    /// value of `choices` is the chosen options, one per line.
    kind: String,
    options: Vec<String>,
    /// The value on this task, when it has one.
    value: Option<Value>,
}

/// The project and its parents, nearest first.
fn project_chain(projects: &Value, project_id: Option<&str>) -> (Vec<String>, Option<String>) {
    let list = projects.get("projects").and_then(Value::as_array);
    let find = |id: &str| {
        list.into_iter()
            .flatten()
            .find(|project| project.get("id").and_then(Value::as_str) == Some(id))
    };
    let mut chain = Vec::new();
    let mut workspace = None;
    let mut next = project_id.map(str::to_owned);
    while let Some(id) = next.take() {
        if chain.len() >= MAX_DEPTH || chain.contains(&id) {
            break;
        }
        let project = find(&id);
        if chain.is_empty() {
            workspace = project
                .and_then(|project| project.get("workspace_id"))
                .and_then(Value::as_str)
                .map(str::to_owned);
        }
        next = project
            .and_then(|project| project.get("parent_id"))
            .and_then(Value::as_str)
            .map(str::to_owned);
        chain.push(id);
    }
    (chain, workspace)
}

/// The definitions that apply to a task in `project_id`: global ones, those of its
/// workspace, and those of the project or a parent. OpenTodo has the last word;
/// a value it refuses comes back as its own message.
fn applicable(
    definitions: &Value,
    projects: &Value,
    project_id: Option<&str>,
    values: Option<&Value>,
) -> Vec<FieldRow> {
    let (chain, workspace) = project_chain(projects, project_id);
    let mut rows: Vec<(f64, FieldRow)> = definitions
        .get("fields")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|field| field.get("deleted_at").is_none_or(Value::is_null))
        .filter(|field| {
            let own_project = field.get("project_id").and_then(Value::as_str);
            let own_workspace = field.get("workspace_id").and_then(Value::as_str);
            match (own_project, own_workspace) {
                (Some(project), _) => chain.iter().any(|id| id == project),
                (None, Some("*")) => true,
                (None, own) => own == workspace.as_deref(),
            }
        })
        .filter_map(|field| {
            let id = field
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| opentodo_api::valid_path_id(id))?;
            let name = field.get("name").and_then(Value::as_str)?;
            let kind = field.get("type").and_then(Value::as_str)?;
            if !matches!(
                kind,
                "text" | "number" | "date" | "choice" | "choices" | "link" | "checkbox"
            ) {
                return None;
            }
            let options = field
                .get("options")
                .and_then(Value::as_str)
                .filter(|_| matches!(kind, "choice" | "choices"))
                .map(|text| {
                    text.lines()
                        .filter(|line| !line.is_empty())
                        .take(MAX_OPTIONS)
                        .map(|line| line.chars().take(100).collect())
                        .collect()
                })
                .unwrap_or_default();
            let position = field
                .get("position")
                .and_then(Value::as_f64)
                .unwrap_or_default();
            Some((
                position,
                FieldRow {
                    id: id.to_owned(),
                    name: name.chars().take(100).collect(),
                    kind: kind.to_owned(),
                    options,
                    value: values
                        .and_then(|values| values.get(id))
                        .filter(|value| !value.is_null())
                        .cloned(),
                },
            ))
        })
        .collect();
    rows.sort_by(|a, b| a.0.total_cmp(&b.0));
    rows.into_iter().take(MAX_FIELDS).map(|row| row.1).collect()
}

/// A value that can go into a field: text, a finite number, or a boolean. Several
/// choices are one text with a line for each. Which of them a field takes is OpenTodo's to say.
fn plain_value(value: &Value) -> Result<(), String> {
    let fine = match value {
        Value::String(text) => {
            text.lines().count() <= MAX_OPTIONS
                && text
                    .lines()
                    .all(|line| line.chars().count() <= MAX_TEXT_CHARS)
        }
        Value::Number(number) => number.as_f64().is_some_and(f64::is_finite),
        Value::Bool(_) => true,
        _ => false,
    };
    if fine {
        Ok(())
    } else {
        Err("That value cannot be saved in a field.".into())
    }
}

/// The custom fields that apply to a task, with the task's values.
#[tauri::command]
pub async fn task_fields(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Vec<FieldRow>, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let origin = &account.server_origin;
    let (task, definitions, projects) = tokio::try_join!(
        opentodo_api::get_task(origin, &token, &task_id),
        opentodo_api::list_fields(origin, &token),
        opentodo_api::list_projects(origin, &token),
    )?;
    Ok(applicable(
        &definitions,
        &projects,
        task.get("project_id").and_then(Value::as_str),
        task.get("fields"),
    ))
}

/// Writes one value of one field, or clears it with `None`, and returns what
/// OpenTodo kept.
#[tauri::command]
pub async fn set_task_field(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    field_id: String,
    value: Option<Value>,
) -> Result<Option<Value>, String> {
    task_view::require_open(&window, &state, &task_id)?;
    if !opentodo_api::valid_path_id(&field_id) {
        return Err("This field is no longer available.".into());
    }
    if let Some(value) = &value {
        plain_value(value)?;
    }
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let body = json!({ "fields": { field_id.as_str(): value } });
    let saved =
        opentodo_api::patch_task(&account.server_origin, &token, &task_id, &body, None).await?;
    Ok(saved
        .get("fields")
        .and_then(|fields| fields.get(field_id.as_str()))
        .filter(|value| !value.is_null())
        .cloned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn definitions() -> Value {
        json!({ "fields": [
            { "id": "g", "name": "Global", "type": "number", "workspace_id": "*", "position": 3 },
            { "id": "w", "name": "Workspace", "type": "text", "workspace_id": "ws", "position": 2 },
            { "id": "d", "name": "Default", "type": "text", "workspace_id": null, "position": 1 },
            { "id": "p", "name": "Project", "type": "choice", "project_id": "child",
              "options": "Low\n\nHigh", "position": 0 },
            { "id": "q", "name": "Parent", "type": "checkbox", "project_id": "parent", "position": 4 },
            { "id": "o", "name": "Other", "type": "date", "project_id": "other", "position": 5 },
            { "id": "x", "name": "Gone", "type": "text", "workspace_id": "*", "deleted_at": 9 },
            { "id": "m", "name": "People", "type": "choices", "project_id": "other",
              "options": "Anna\nLuca", "position": 6 },
            { "id": "y", "name": "Odd", "type": "colour", "workspace_id": "*" },
        ] })
    }

    fn projects() -> Value {
        json!({ "projects": [
            { "id": "parent", "workspace_id": "ws" },
            { "id": "child", "parent_id": "parent", "workspace_id": "ws" },
            { "id": "other", "workspace_id": "elsewhere" },
        ] })
    }

    fn names(rows: &[FieldRow]) -> Vec<&str> {
        rows.iter().map(|row| row.name.as_str()).collect()
    }

    #[test]
    fn a_project_gets_its_own_fields_its_parents_its_workspaces_and_global_ones() {
        let rows = applicable(&definitions(), &projects(), Some("child"), None);
        assert_eq!(names(&rows), ["Project", "Workspace", "Global", "Parent"]);
        assert_eq!(rows[0].options, ["Low", "High"]);
    }

    #[test]
    fn a_task_without_a_project_gets_global_and_default_workspace_fields() {
        let rows = applicable(&definitions(), &projects(), None, None);
        assert_eq!(names(&rows), ["Default", "Global"]);
    }

    #[test]
    fn a_multiple_choice_field_has_its_options_and_every_chosen_one() {
        let values = json!({ "m": "Anna\nLuca" });
        let rows = applicable(&definitions(), &projects(), Some("other"), Some(&values));
        let people = rows.iter().find(|row| row.id == "m").unwrap();
        assert_eq!(people.kind, "choices");
        assert_eq!(people.options, ["Anna", "Luca"]);
        assert_eq!(people.value, Some(json!("Anna\nLuca")));
    }

    #[test]
    fn values_come_from_the_task() {
        let values = json!({ "g": 120, "w": null });
        let rows = applicable(&definitions(), &projects(), Some("child"), Some(&values));
        let global = rows.iter().find(|row| row.id == "g").unwrap();
        assert_eq!(global.value, Some(json!(120)));
        assert!(rows
            .iter()
            .find(|row| row.id == "w")
            .unwrap()
            .value
            .is_none());
    }

    #[test]
    fn only_plain_values_are_sent() {
        assert!(plain_value(&json!("text")).is_ok());
        assert!(plain_value(&json!(1.5)).is_ok());
        assert!(plain_value(&json!(true)).is_ok());
        assert!(plain_value(&json!([1])).is_err());
        assert!(plain_value(&json!({ "a": 1 })).is_err());
        assert!(plain_value(&json!("x".repeat(2001))).is_err());
        // Every option of a long multiple choice, and one more than there can be.
        let options = |count: usize| vec!["x".repeat(100); count].join("\n");
        assert!(plain_value(&json!(options(50))).is_ok());
        assert!(plain_value(&json!(options(51))).is_err());
    }

    #[test]
    fn a_loop_of_parents_ends() {
        let projects = json!({ "projects": [
            { "id": "a", "parent_id": "b" }, { "id": "b", "parent_id": "a" },
        ] });
        assert_eq!(project_chain(&projects, Some("a")).0, ["a", "b"]);
    }
}
