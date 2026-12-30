//! Saved views: the lists an account keeps as filters. The server filters and sorts
//! the tasks of one; the companion only groups them, under the headings OpenTodo uses.
//! Nothing here reads a filter, and nothing is written.

use std::collections::{HashMap, HashSet};

use chrono::NaiveDate;
use serde::Serialize;
use serde_json::Value;

use crate::{
    lists::{self, Entry, Group, Kind, List},
    opentodo_api::{self, CaptureSuggestions},
    planner::{self, Progress},
    workspaces::Workspace,
};

const MAX_VIEWS: usize = 500;
const MAX_WARNINGS: usize = 5;
/// Shared projects asked for their members, to name who a task is assigned to.
const MAX_MEMBER_LISTS: usize = 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GroupBy {
    Project,
    Due,
    Deadline,
    Priority,
    Label,
    Assignee,
    Workspace,
    None,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub id: String,
    name: String,
    color: Option<String>,
    pub group_by: GroupBy,
    /// None for the default workspace.
    #[serde(skip)]
    pub workspace_id: Option<String>,
    /// Whether OpenTodo shows it among the favourites.
    #[serde(skip)]
    pinned: bool,
    #[serde(skip)]
    undated_first: bool,
    #[serde(skip)]
    nested: bool,
}

impl View {
    pub fn is_pinned(&self) -> bool {
        self.pinned
    }
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// The list views in their order. A dashboard has no tasks of its own, only panels
/// that are list views, so it is left out.
pub fn parse(response: &Value) -> Vec<View> {
    let mut found: Vec<(f64, f64, View)> = response
        .get("views")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|view| {
            view.get("deleted_at").is_none_or(Value::is_null)
                && text(view, "kind") != Some("dashboard")
        })
        .filter_map(|view| {
            let id = text(view, "id").filter(|id| opentodo_api::valid_path_id(id))?;
            let name = text(view, "name")?.trim();
            if name.is_empty() {
                return None;
            }
            let number = |key: &str| view.get(key).and_then(Value::as_f64).unwrap_or_default();
            Some((
                number("position"),
                number("created_at"),
                View {
                    id: id.to_owned(),
                    name: name.chars().take(200).collect(),
                    color: view.get("color").and_then(opentodo_api::safe_color),
                    group_by: match text(view, "group_by") {
                        Some("due") => GroupBy::Due,
                        Some("deadline") => GroupBy::Deadline,
                        Some("priority") => GroupBy::Priority,
                        Some("label") => GroupBy::Label,
                        Some("assignee") => GroupBy::Assignee,
                        Some("workspace") => GroupBy::Workspace,
                        Some("none") => GroupBy::None,
                        _ => GroupBy::Project,
                    },
                    workspace_id: text(view, "workspace_id")
                        .filter(|id| opentodo_api::valid_path_id(id))
                        .map(str::to_owned),
                    pinned: view.get("pinned") == Some(&Value::Bool(true)),
                    undated_first: text(view, "undated") == Some("first"),
                    nested: text(view, "subtasks") == Some("nested"),
                },
            ))
        })
        .collect();
    found.sort_by(|a, b| {
        a.0.total_cmp(&b.0)
            .then_with(|| a.1.total_cmp(&b.1))
            .then_with(|| a.2.id.cmp(&b.2.id))
    });
    found.truncate(MAX_VIEWS);
    found.into_iter().map(|(_, _, view)| view).collect()
}

/// The account's favourites as the sidebar of the web app lists them: the stored entries
/// in their order, then the pinned views they do not name. Whether a pinned view is one
/// is up to the view, not to the entry. `None` when the server does not send the field.
pub fn favourites(stored: &Value, views: &[View]) -> Option<Vec<String>> {
    let stored = stored.as_array()?;
    let pinned = views.iter().filter(|view| view.pinned);
    let unpinned: HashSet<String> = views
        .iter()
        .filter(|view| !view.pinned)
        .map(|view| format!("view:{}", view.id))
        .collect();
    let mut seen = HashSet::new();
    let shown = stored
        .iter()
        .filter_map(Value::as_str)
        .filter(|entry| {
            // Notes and OpenTodo's own lists can be favourites too, but not here.
            entry.split_once(':').is_some_and(|(kind, id)| {
                matches!(kind, "project" | "label" | "view") && opentodo_api::valid_path_id(id)
            })
        })
        .map(str::to_owned)
        .chain(pinned.map(|view| format!("view:{}", view.id)))
        .filter(|entry| !unpinned.contains(entry) && seen.insert(entry.clone()))
        .collect();
    Some(shown)
}

/// What to say when the server does not give the tasks of a view that exists.
pub fn refusal(problem: String) -> String {
    if problem.contains("(HTTP 404)") {
        return "Opening a saved view needs OpenTodo 1.21.1 or newer on your server.".into();
    }
    problem
}

/// The projects whose members are needed to name the people of an assignee grouping.
pub fn shared_projects(response: &Value, me: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    response
        .get("tasks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|task| planner::assignees(task).iter().any(|id| *id != me))
        .filter_map(|task| text(task, "project_id"))
        .filter(|project| seen.insert(project.to_owned()))
        .take(MAX_MEMBER_LISTS)
        .map(str::to_owned)
        .collect()
}

/// Everything the headings of a view are made of.
pub struct Context<'a> {
    /// Of every workspace: a filter may name another one.
    pub suggestions: &'a CaptureSuggestions,
    pub workspaces: &'a [Workspace],
    /// Other people by id and name.
    pub people: &'a [(String, String)],
    pub counts: &'a HashMap<String, Progress>,
    pub me: &'a str,
    pub today: NaiveDate,
}

/// Every project in the order the sidebar draws the tree, named by its path.
fn project_headings(suggestions: &CaptureSuggestions) -> Vec<(String, String)> {
    let by_id: HashMap<&str, usize> = suggestions
        .projects
        .iter()
        .enumerate()
        .map(|(index, project)| (project.id.as_str(), index))
        .collect();
    let mut paths: Vec<Vec<usize>> = (0..suggestions.projects.len())
        .map(|index| {
            let mut path = vec![index];
            let mut current = index;
            while let Some(parent) = suggestions.projects[current]
                .parent_id
                .as_deref()
                .and_then(|parent| by_id.get(parent).copied())
                .filter(|parent| !path.contains(parent))
            {
                path.push(parent);
                current = parent;
            }
            path.reverse();
            path
        })
        .collect();
    paths.sort();
    paths
        .into_iter()
        .filter_map(|path| {
            let names: Vec<&str> = path
                .iter()
                .map(|index| suggestions.projects[*index].name.as_str())
                .collect();
            let last = *path.last()?;
            Some((suggestions.projects[last].id.clone(), names.join(" › ")))
        })
        .collect()
}

/// The heading a task goes under. A task with several labels is listed once, under
/// the first of them, because a list selects and opens a task by its id.
fn heading(task: &Value, view: &View, context: &Context, project: Option<&str>) -> String {
    let day = |date: Option<&str>| match date
        .and_then(|date| NaiveDate::parse_from_str(date.get(..10)?, "%Y-%m-%d").ok())
    {
        Some(date) if date < context.today => "day:earlier".to_owned(),
        Some(date) => format!("day:{}", date.format("%Y-%m-%d")),
        None => "day:none".to_owned(),
    };
    match view.group_by {
        GroupBy::None => "all".into(),
        GroupBy::Project => project.unwrap_or("none").into(),
        GroupBy::Due => day(task.get("due").and_then(|due| text(due, "date"))),
        GroupBy::Deadline => day(text(task, "deadline")),
        GroupBy::Priority => {
            let priority = task.get("priority").and_then(Value::as_u64);
            format!("p{}", priority.filter(|p| (1..=4).contains(p)).unwrap_or(4))
        }
        GroupBy::Label => {
            let own: HashSet<&str> = task
                .get("labels")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            context
                .suggestions
                .labels
                .iter()
                .find(|label| own.contains(label.id.as_str()))
                .map_or("none".into(), |label| label.id.clone())
        }
        // Listed once, under the first of its people, as with labels.
        GroupBy::Assignee => match planner::assignees(task).first().copied() {
            None => "person:".into(),
            Some(id) if id == context.me || context.people.iter().any(|(known, _)| known == id) => {
                format!("person:{id}")
            }
            Some(_) => "person:?".into(),
        },
        GroupBy::Workspace => {
            let default = context.workspaces.first().map(|first| first.id.as_str());
            let named = match project {
                Some(id) => context
                    .suggestions
                    .projects
                    .iter()
                    .find(|project| project.id == id)
                    .and_then(|project| project.workspace_id.as_deref()),
                None => text(task, "workspace_id"),
            };
            match named.or(default) {
                Some(id) if context.workspaces.iter().any(|known| known.id == id) => id.into(),
                _ => "all".into(),
            }
        }
    }
}

/// The headings in the order they are shown. A day is named by the window.
fn headings(view: &View, context: &Context, used: &HashSet<String>) -> Vec<(String, String)> {
    let pair = |key: &str, name: &str| (key.to_owned(), name.to_owned());
    match view.group_by {
        GroupBy::None => vec![pair("all", "")],
        GroupBy::Project => std::iter::once(pair("none", "No project"))
            .chain(project_headings(context.suggestions))
            .collect(),
        GroupBy::Due | GroupBy::Deadline => {
            let none = if view.group_by == GroupBy::Due {
                pair("day:none", "No date")
            } else {
                pair("day:none", "No deadline")
            };
            let mut days: Vec<(String, String)> = used
                .iter()
                .filter(|key| !matches!(key.as_str(), "day:none" | "day:earlier"))
                .map(|key| pair(key, key.trim_start_matches("day:")))
                .collect();
            days.sort();
            days.insert(0, pair("day:earlier", "Earlier"));
            let place = if view.undated_first { 0 } else { days.len() };
            days.insert(place, none);
            days
        }
        GroupBy::Priority => vec![
            pair("p1", "Priority 1"),
            pair("p2", "Priority 2"),
            pair("p3", "Priority 3"),
            pair("p4", "No priority"),
        ],
        GroupBy::Label => context
            .suggestions
            .labels
            .iter()
            .map(|label| pair(&label.id, &label.name))
            .chain([pair("none", "No label")])
            .collect(),
        GroupBy::Assignee => {
            let mut people: Vec<&(String, String)> = context
                .people
                .iter()
                .filter(|(id, _)| id != context.me)
                .collect();
            people.sort_by_key(|(id, name)| (name.to_lowercase(), id.clone()));
            people.dedup_by_key(|(id, _)| id.clone());
            std::iter::once((format!("person:{}", context.me), "You".to_owned()))
                .chain(
                    people
                        .into_iter()
                        .map(|(id, name)| (format!("person:{id}"), name.clone())),
                )
                .chain([pair("person:?", "Other"), pair("person:", "Unassigned")])
                .collect()
        }
        GroupBy::Workspace => context
            .workspaces
            .iter()
            .map(|workspace| pair(&workspace.id, workspace.name()))
            .chain([pair("all", "")])
            .collect(),
    }
}

/// The tasks the server chose for a view, in its order, under the view's headings.
pub fn list(response: &Value, view: &View, context: &Context) -> Result<List, String> {
    let tasks = lists::tasks(response)?;
    let (mut open, mut done) = (0, 0);
    let mut inbox_only = true;
    let mut grouped: HashMap<String, Vec<Entry>> = HashMap::new();
    let mut used = HashSet::new();
    for task in tasks {
        let Some(row) = planner::row(task, context.suggestions) else {
            continue;
        };
        let row = row.counted(context.counts);
        if row.completed {
            done += 1;
        } else {
            open += 1;
        }
        // The server's order decides what a bounded list leaves out.
        if open + done > planner::MAX_ROWS {
            continue;
        }
        let project = text(task, "project_id");
        if project.is_none() {
            inbox_only &= planner::in_inbox(task) && !row.completed;
        }
        let key = heading(task, view, context, project);
        used.insert(key.clone());
        grouped.entry(key).or_default().push(Entry { task, row });
    }
    let groups = headings(view, context, &used)
        .into_iter()
        .filter_map(|(key, name)| {
            let entries = grouped.remove(&key)?;
            let inbox = view.group_by == GroupBy::Project && key == "none" && inbox_only;
            Some(Group {
                name: if inbox { "Inbox".into() } else { name },
                key,
                later: false,
                archived: false,
                rows: if view.nested {
                    lists::under_parents(entries)
                } else {
                    entries.into_iter().map(|entry| entry.row).collect()
                },
            })
        })
        .collect();
    let warnings = response
        .get("warnings")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|warning| warning.trim().chars().take(200).collect::<String>())
        .filter(|warning| !warning.is_empty())
        .take(MAX_WARNINGS)
        .collect();
    Ok(List {
        kind: Kind::View,
        id: view.id.clone(),
        groups,
        open,
        done,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use chrono::NaiveDate;
    use serde_json::{json, Value};

    use super::{favourites, list, parse, refusal, shared_projects, Context};
    use crate::{
        opentodo_api::{CaptureLabelSuggestion, CaptureProjectSuggestion, CaptureSuggestions},
        workspaces,
    };

    fn suggestions() -> CaptureSuggestions {
        let project = |id: &str, name: &str, parent: Option<&str>, workspace: Option<&str>| {
            CaptureProjectSuggestion {
                id: id.into(),
                name: name.into(),
                parent_id: parent.map(str::to_owned),
                color: None,
                workspace_id: workspace.map(str::to_owned),
            }
        };
        let label = |id: &str| CaptureLabelSuggestion {
            id: id.into(),
            name: id.into(),
            color: None,
            workspace_id: None,
        };
        CaptureSuggestions {
            projects: vec![
                project("work", "Work", None, None),
                project("home", "Home", None, Some("w2")),
                project("design", "Design", Some("work"), None),
            ],
            labels: vec![label("call"), label("deep")],
        }
    }

    fn tasks() -> Value {
        json!({ "tasks": [
            { "id": "late", "title": "Late", "project_id": "home", "priority": 1,
              "due": { "date": "2026-12-01" }, "labels": ["deep", "call"], "assignee_id": "ana" },
            { "id": "child", "title": "Child", "project_id": "design", "parent_id": "today",
              "due": { "date": "2026-12-07" }, "priority": 2, "assignee_id": "me" },
            { "id": "today", "title": "Today", "project_id": "design", "priority": 9,
              "due": { "date": "2026-12-05", "time": "10:00" }, "labels": ["deep"], "assignee_id": "gone" },
            { "id": "loose", "title": "Loose", "deadline": "2026-12-06" },
            { "id": "done", "title": "Done", "project_id": "work", "completed_at": 1 },
            { "id": "archived", "title": "Archived", "project_id": "old" },
        ], "warnings": ["Unknown label: home", " "] })
    }

    /// Every group as "key/name: ids".
    fn shape(view: Value, tasks: &Value) -> Vec<String> {
        let views = parse(&json!({ "views": [view] }));
        let workspaces = workspaces::parse(&json!({ "workspaces": [
            { "id": "w2", "name": "Family" }, { "id": "w1", "name": "Personal", "default": true },
        ] }));
        let context = Context {
            suggestions: &suggestions(),
            workspaces: &workspaces,
            people: &[("ana".into(), "Ana".into()), ("me".into(), "Me".into())],
            counts: &HashMap::new(),
            me: "me",
            today: NaiveDate::from_ymd_opt(2026, 12, 5).unwrap(),
        };
        let found = list(tasks, &views[0], &context).unwrap();
        assert_eq!((found.open, found.done), (4, 1));
        assert_eq!(found.warnings, ["Unknown label: home"]);
        found
            .groups
            .iter()
            .map(|group| {
                let rows: Vec<String> = group
                    .rows
                    .iter()
                    .map(|row| format!("{}{}", ">".repeat(row.depth.into()), row.id))
                    .collect();
                format!("{}/{}: {}", group.key, group.name, rows.join(" "))
            })
            .collect()
    }

    fn by(group_by: &str) -> Vec<String> {
        shape(
            json!({ "id": "v", "name": "V", "group_by": group_by }),
            &tasks(),
        )
    }

    #[test]
    fn lists_the_views_in_order_without_dashboards_and_deleted_ones() {
        let found = parse(&json!({ "views": [
            { "id": "b", "name": " Second ", "position": 2, "color": "#64748b" },
            { "id": "z", "name": "Tie, later", "position": 1, "created_at": 9 },
            { "id": "a", "name": "First", "position": 1, "created_at": 3, "color": "url(x)" },
            { "id": "d", "name": "Board", "kind": "dashboard" },
            { "id": "gone", "name": "Gone", "deleted_at": 4 },
            { "id": "../x", "name": "Bad" },
            { "id": "blank", "name": " " },
        ] }));
        let names: Vec<&str> = found.iter().map(|view| view.name.as_str()).collect();
        assert_eq!(names, ["First", "Tie, later", "Second"]);
        assert_eq!(found[0].color, None);
        assert!(parse(&Value::Null).is_empty());
    }

    #[test]
    fn lists_the_favourites_of_the_account_as_the_web_app_does() {
        let views = parse(&json!({ "views": [
            { "id": "late", "name": "Late", "position": 3, "pinned": true },
            { "id": "early", "name": "Early", "position": 1, "pinned": true },
            { "id": "named", "name": "Named", "position": 2, "pinned": true },
            { "id": "off", "name": "Off", "position": 4, "pinned": false },
            { "id": "never", "name": "Never", "position": 5 },
        ] }));
        let stored = json!([
            "label:call",
            "view:named",
            "view:off",
            "note:n",
            "list:waiting",
            "project:work",
            "label:call",
            "project:../x",
            "project",
            "",
            7,
        ]);
        assert_eq!(
            favourites(&stored, &views).unwrap(),
            [
                "label:call",
                "view:named",
                "project:work",
                "view:early",
                "view:late"
            ]
        );
        assert_eq!(favourites(&json!([]), &views).unwrap().len(), 3);
        assert_eq!(favourites(&Value::Null, &views), None);
    }

    #[test]
    fn groups_by_project_in_tree_order_by_default() {
        let expected = [
            "none/Inbox: loose",
            "work/Work: done",
            "design/Work › Design: child today",
            "home/Home: late",
        ];
        assert_eq!(by("project"), expected);
        assert_eq!(by("something new"), expected);
    }

    #[test]
    fn groups_by_day_with_the_undated_last_or_first() {
        assert_eq!(
            by("due"),
            [
                "day:earlier/Earlier: late",
                "day:2026-12-05/2026-12-05: today",
                "day:2026-12-07/2026-12-07: child",
                "day:none/No date: loose done",
            ]
        );
        let first = shape(
            json!({ "id": "v", "name": "V", "group_by": "deadline", "undated": "first" }),
            &tasks(),
        );
        assert_eq!(
            first,
            [
                "day:none/No deadline: late child today done",
                "day:2026-12-06/2026-12-06: loose",
            ]
        );
    }

    #[test]
    fn groups_by_priority_label_person_and_workspace() {
        assert_eq!(
            by("priority"),
            [
                "p1/Priority 1: late",
                "p2/Priority 2: child",
                "p4/No priority: today loose done",
            ]
        );
        assert_eq!(
            by("label"),
            [
                "call/call: late",
                "deep/deep: today",
                "none/No label: child loose done",
            ]
        );
        assert_eq!(
            by("assignee"),
            [
                "person:me/You: child",
                "person:ana/Ana: late",
                "person:?/Other: today",
                "person:/Unassigned: loose done",
            ]
        );
        assert_eq!(
            by("workspace"),
            ["w1/Personal: child today loose done", "w2/Family: late",]
        );
    }

    #[test]
    fn keeps_the_servers_order_and_nests_only_when_the_view_does() {
        assert_eq!(by("none"), ["all/: late child today loose done"]);
        let nested = shape(
            json!({ "id": "v", "name": "V", "group_by": "none", "subtasks": "nested" }),
            &tasks(),
        );
        assert_eq!(nested, ["all/: late today >child loose done"]);
    }

    #[test]
    fn asks_only_shared_projects_for_people() {
        assert_eq!(shared_projects(&tasks(), "me"), ["home", "design"]);
        assert!(shared_projects(&Value::Null, "me").is_empty());
    }

    #[test]
    fn explains_a_server_without_the_route() {
        assert!(refusal("Not found (HTTP 404)".into()).contains("1.21.1"));
        assert_eq!(refusal("Other (HTTP 409)".into()), "Other (HTTP 409)");
    }
}
