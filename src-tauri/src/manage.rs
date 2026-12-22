//! Creating, changing, and deleting projects, labels, and sections from the Planner. Nothing
//! is deleted without the window asking first, and each change is one write to the server.

use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, desktop, name_cache, opentodo_api, AppState};

const MAX_NAME_CHARS: usize = 100;

#[derive(Debug, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    CreateProject {
        name: String,
        color: String,
    },
    EditProject {
        id: String,
        name: String,
        color: Option<String>,
    },
    ArchiveProject {
        id: String,
    },
    CreateLabel {
        name: String,
        color: String,
        workspace: Option<String>,
    },
    EditLabel {
        id: String,
        name: String,
        color: Option<String>,
    },
    CreateSection {
        project_id: String,
        name: String,
    },
    RenameSection {
        id: String,
        name: String,
    },
    /// Archives a section, or brings it back. Its tasks are not changed.
    ArchiveSection {
        id: String,
        archived: bool,
    },
}

#[derive(Debug, PartialEq)]
pub struct Write {
    /// A new item; otherwise a change to the one the path names.
    pub create: bool,
    pub path: String,
    pub body: Value,
}

fn name(value: &str) -> Result<String, String> {
    let name = value.trim();
    if name.is_empty() {
        return Err("Enter a name.".into());
    }
    if name.chars().count() > MAX_NAME_CHARS || name.chars().any(char::is_control) {
        return Err(format!("Use a name of up to {MAX_NAME_CHARS} characters."));
    }
    Ok(name.to_owned())
}

fn color(value: &str) -> Result<&str, String> {
    value
        .strip_prefix('#')
        .filter(|hex| hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()))
        .map(|_| value)
        .ok_or_else(|| "Choose one of the colours.".into())
}

fn id_of(value: &str) -> Result<&str, String> {
    if opentodo_api::valid_path_id(value) {
        Ok(value)
    } else {
        Err("This item is no longer available. Refresh the Planner.".into())
    }
}

/// A name and, only when one was chosen, a colour: another colour stays as it is.
fn edit(path: String, new_name: &str, new_color: Option<&str>) -> Result<Write, String> {
    let mut body = Map::new();
    body.insert("name".into(), name(new_name)?.into());
    if let Some(new_color) = new_color {
        body.insert("color".into(), color(new_color)?.into());
    }
    Ok(Write {
        create: false,
        path,
        body: body.into(),
    })
}

fn create(path: &str, body: Value) -> Write {
    Write {
        create: true,
        path: path.to_owned(),
        body,
    }
}

impl Change {
    fn write(&self) -> Result<Write, String> {
        Ok(match self {
            Change::CreateProject {
                name: new,
                color: hue,
            } => create(
                "/projects",
                json!({ "name": name(new)?, "color": color(hue)? }),
            ),
            Change::EditProject {
                id: project,
                name: new,
                color: hue,
            } => edit(
                format!("/projects/{}", id_of(project)?),
                new,
                hue.as_deref(),
            )?,
            // The server takes this field only by itself.
            Change::ArchiveProject { id: project } => Write {
                create: false,
                path: format!("/projects/{}", id_of(project)?),
                body: json!({ "archived": true }),
            },
            Change::CreateLabel {
                name: new,
                color: hue,
                workspace,
            } => {
                let mut body = json!({ "name": name(new)?, "color": color(hue)? });
                if let Some(workspace) = workspace {
                    body["workspace_id"] = id_of(workspace)?.into();
                }
                create("/labels", body)
            }
            Change::EditLabel {
                id: label,
                name: new,
                color: hue,
            } => edit(format!("/labels/{}", id_of(label)?), new, hue.as_deref())?,
            Change::CreateSection {
                project_id,
                name: new,
            } => create(
                "/sections",
                json!({ "project_id": id_of(project_id)?, "name": name(new)? }),
            ),
            Change::RenameSection {
                id: section,
                name: new,
            } => edit(format!("/sections/{}", id_of(section)?), new, None)?,
            Change::ArchiveSection {
                id: section,
                archived,
            } => Write {
                create: false,
                path: format!("/sections/{}", id_of(section)?),
                body: json!({ "archived_at": archived.then(|| Utc::now().timestamp_millis()) }),
            },
        })
    }
}

fn collection(kind: &str) -> Result<&'static str, String> {
    match kind {
        "project" => Ok("projects"),
        "label" => Ok("labels"),
        "section" => Ok("sections"),
        _ => Err("This cannot be deleted here.".into()),
    }
}

/// Deletes a project (to the OpenTodo Trash), a label, or a section. The window asks first.
#[tauri::command]
pub async fn delete_list(
    app: AppHandle,
    window: WebviewWindow,
    kind: String,
    id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let collection = collection(&kind)?;
    let id = id_of(&id)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let deleted =
        opentodo_api::delete_list_item(&account.server_origin, &token, collection, id).await;
    // Even a failed answer may follow a write that happened.
    name_cache::forget();
    deleted
}

/// Writes one change and returns the id of what was created or changed.
#[tauri::command]
pub async fn manage_list(
    app: AppHandle,
    window: WebviewWindow,
    change: Change,
    request_key: String,
) -> Result<String, String> {
    desktop::require_task_window(&window)?;
    let write = change.write()?;
    let key = id_of(&request_key)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let saved = opentodo_api::write_list(&account.server_origin, &token, &write, key).await;
    // Even a failed answer may follow a write that happened.
    name_cache::forget();
    saved
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(change: Value) -> Result<Write, String> {
        serde_json::from_value::<Change>(change)
            .map_err(|error| error.to_string())?
            .write()
    }

    #[test]
    fn deletes_only_projects_labels_and_sections() {
        assert_eq!(collection("project"), Ok("projects"));
        assert_eq!(collection("label"), Ok("labels"));
        assert_eq!(collection("section"), Ok("sections"));
        assert!(collection("task").is_err());
    }

    #[test]
    fn creates_with_only_documented_fields() {
        let project =
            write(json!({ "action": "createProject", "name": " Garden ", "color": "#16a34a" }))
                .unwrap();
        assert_eq!(project.path, "/projects");
        assert!(project.create);
        assert_eq!(
            project.body,
            json!({ "name": "Garden", "color": "#16a34a" })
        );
        let section =
            write(json!({ "action": "createSection", "projectId": "p1", "name": "Doing" }))
                .unwrap();
        assert_eq!(section.body, json!({ "project_id": "p1", "name": "Doing" }));
        let label = write(json!({
            "action": "createLabel", "name": "call", "color": "#2563eb", "workspace": "w2"
        }))
        .unwrap();
        assert_eq!(label.body["workspace_id"], "w2");
    }

    #[test]
    fn keeps_a_colour_that_was_not_chosen_and_archives_by_itself() {
        let renamed =
            write(json!({ "action": "editProject", "id": "p1", "name": "Home" })).unwrap();
        assert_eq!(renamed.path, "/projects/p1");
        assert!(!renamed.create);
        assert_eq!(renamed.body, json!({ "name": "Home" }));
        let archived = write(json!({ "action": "archiveProject", "id": "p1" })).unwrap();
        assert_eq!(archived.body, json!({ "archived": true }));
    }

    #[test]
    fn archives_a_section_with_a_time_and_brings_it_back_with_none() {
        let archive = |archived: bool| {
            write(json!({ "action": "archiveSection", "id": "s1", "archived": archived })).unwrap()
        };
        let archived = archive(true);
        assert_eq!(archived.path, "/sections/s1");
        assert!(!archived.create);
        assert!(archived.body["archived_at"].as_i64().unwrap() > 0);
        assert_eq!(archive(false).body, json!({ "archived_at": null }));
    }

    #[test]
    fn refuses_what_is_not_a_name_a_colour_or_an_id() {
        let label = |name: &str, color: &str| {
            write(json!({ "action": "createLabel", "name": name, "color": color }))
        };
        assert!(label("  ", "#2563eb").is_err());
        assert!(label("a\nb", "#2563eb").is_err());
        assert!(label(&"x".repeat(101), "#2563eb").is_err());
        assert!(label("ok", "red").is_err());
        assert!(label("ok", "#12345g").is_err());
        assert!(
            write(json!({ "action": "renameSection", "id": "../tasks", "name": "x" })).is_err()
        );
        assert!(write(json!({ "action": "deleteProject", "id": "p1" })).is_err());
    }
}
