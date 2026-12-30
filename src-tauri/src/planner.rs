//! The Planner page of the floating window: today, upcoming, and inbox tasks, and
//! the calendar. What it shows is read when the page asks, held only in memory, sent to that window
//! alone, and released when it is dismissed.

use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
};

use chrono::{DateTime, Local, NaiveDate};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{
    account, calendar, desktop, lists, name_cache, opentodo_api, task_view, timer, views,
    workspaces, AppState,
};

pub const MAX_ROWS: usize = 300;
const MAX_ROW_LABELS: usize = 8;

#[derive(Default)]
pub struct Planner(Mutex<Option<Listed>>);

/// The tasks the window currently shows, which it may open and change.
struct Listed {
    account_key: String,
    ids: HashSet<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub id: String,
    title: String,
    priority: u64,
    /// The day the task belongs to: its do date or deadline, whichever is first.
    date: Option<String>,
    time: Option<String>,
    due: Option<String>,
    deadline: Option<String>,
    pub recurring: bool,
    subtask: bool,
    /// How far under its parent a project or label list draws it.
    pub depth: u8,
    has_description: bool,
    pub completed: bool,
    project: Option<String>,
    project_color: Option<String>,
    /// The workspace's id; none for the default one.
    workspace: Option<String>,
    labels: Vec<Tag>,
    estimate: Option<u64>,
    /// The section it is filed under.
    section: Option<String>,
    /// Its direct subtasks: how many are done, and how many there are.
    subtasks: Option<Progress>,
    /// Where the task sits in OpenTodo's manual order.
    pub position: f64,
    #[serde(skip)]
    completed_at: i64,
}

/// How many of a task's direct subtasks are done.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Progress {
    done: usize,
    total: usize,
}

/// The progress of every task that has subtasks, from the whole list. A deleted
/// subtask counts nowhere, and a subtask's own subtasks count toward it.
pub fn child_counts(tasks: &[Value]) -> HashMap<String, Progress> {
    let mut counts: HashMap<String, Progress> = HashMap::new();
    for task in tasks {
        let Some(parent) = task.get("parent_id").and_then(Value::as_str) else {
            continue;
        };
        if task.get("deleted_at").is_some_and(|at| !at.is_null()) {
            continue;
        }
        let entry = counts
            .entry(parent.to_owned())
            .or_insert(Progress { done: 0, total: 0 });
        entry.total += 1;
        if task.get("completed_at").is_some_and(|at| !at.is_null()) {
            entry.done += 1;
        }
    }
    counts
}

impl Row {
    /// Notes how far along its subtasks are.
    pub fn counted(mut self, counts: &HashMap<String, Progress>) -> Self {
        self.subtasks = counts.get(&self.id).copied();
        self
    }
}

#[derive(Clone, Debug, Serialize)]
struct Tag {
    name: String,
    color: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
struct Heading {
    id: String,
    name: String,
}

/// The Inbox's sections in their order, empty ones too, so tasks can be moved there.
fn inbox_headings(response: Option<&Value>) -> Vec<Heading> {
    response
        .and_then(|response| lists::sections_of(response, "").ok())
        .unwrap_or_default()
        .into_iter()
        .map(|section| Heading {
            id: section.id,
            name: section.name,
        })
        .collect()
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Sections {
    /// Today's focus. Its tasks stay in the lists below too, which the counts go by.
    focus: Vec<Row>,
    earlier: Vec<Row>,
    due_today: Vec<Row>,
    done: Vec<Row>,
    upcoming: Vec<Row>,
    inbox: Vec<Row>,
    /// Before the lists were bounded.
    upcoming_total: usize,
    inbox_total: usize,
    planned_minutes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannerData {
    today: String,
    #[serde(flatten)]
    sections: Sections,
    suggestions: opentodo_api::CaptureSuggestions,
    inbox_sections: Vec<Heading>,
    timer: Option<timer::Running>,
    calendar: Option<calendar::Calendar>,
    counts: lists::Counts,
    list: Option<lists::List>,
    /// The saved views of the workspace shown.
    views: Vec<views::View>,
    /// The account's favourites as `kind:id`. `None` when the server does not send them.
    favourites: Option<Vec<String>>,
    /// Whether the account could be read; without it, `favourites` says nothing.
    account_read: bool,
    schedule: calendar::Today,
    /// Empty when the account has no second workspace.
    workspaces: Vec<workspaces::Workspace>,
    workspace: String,
}

fn parse_day(value: Option<&Value>) -> Option<NaiveDate> {
    value
        .and_then(Value::as_str)
        .and_then(|date| NaiveDate::parse_from_str(date, "%Y-%m-%d").ok())
}

/// The accounts a task is assigned to, each once: its assignee, then the others
/// a server from OpenTodo 1.31 on lists beside it.
pub fn assignees(task: &Value) -> Vec<&str> {
    let mut people = Vec::new();
    let others = task.get("co_assignees").and_then(Value::as_array);
    for id in task
        .get("assignee_id")
        .into_iter()
        .chain(others.into_iter().flatten())
        .filter_map(Value::as_str)
    {
        if !id.is_empty() && !people.contains(&id) {
            people.push(id);
        }
    }
    people
}

/// A task assigned only to others is theirs to plan.
pub fn is_mine(task: &Value, user_id: &str) -> bool {
    let people = assignees(task);
    people.is_empty() || people.contains(&user_id)
}

pub fn row(task: &Value, suggestions: &opentodo_api::CaptureSuggestions) -> Option<Row> {
    let text = |key: &str| task.get(key).and_then(Value::as_str);
    let present = |key: &str| task.get(key).is_some_and(|value| !value.is_null());
    if present("deleted_at") || task.get("skipped") == Some(&Value::Bool(true)) {
        return None;
    }
    let project = match text("project_id") {
        // A task of an archived or trashed project is out of sight.
        Some(id) => Some(
            suggestions
                .projects
                .iter()
                .find(|project| project.id == id)?,
        ),
        None => None,
    };
    let due = task.get("due").filter(|due| due.is_object());
    let due_day = parse_day(due.and_then(|due| due.get("date")));
    let date = [due_day, parse_day(task.get("deadline"))]
        .into_iter()
        .flatten()
        .min();
    Some(Row {
        id: text("id")
            .filter(|id| opentodo_api::valid_path_id(id))?
            .to_owned(),
        title: text("title")?.chars().take(300).collect(),
        priority: task
            .get("priority")
            .and_then(Value::as_u64)
            .filter(|priority| (1..=4).contains(priority))
            .unwrap_or(4),
        date: date.map(|date| date.format("%Y-%m-%d").to_string()),
        time: due
            .filter(|_| due_day == date)
            .and_then(|due| due.get("time"))
            .and_then(Value::as_str)
            .map(|time| time.chars().take(5).collect()),
        due: opentodo_api::due_text(task),
        deadline: text("deadline").map(|date| date.chars().take(10).collect()),
        recurring: text("recurrence").is_some_and(|rule| !rule.is_empty()),
        subtask: present("parent_id"),
        depth: 0,
        section: text("section_id")
            .filter(|id| !id.is_empty())
            .map(str::to_owned),
        subtasks: None,
        has_description: text("description").is_some_and(|text| !text.trim().is_empty()),
        completed: present("completed_at"),
        project: project.map(|project| project.name.clone()),
        project_color: project.and_then(|project| project.color.clone()),
        workspace: project
            .and_then(|project| project.workspace_id.clone())
            .or_else(|| {
                text("workspace_id")
                    .filter(|id| opentodo_api::valid_path_id(id))
                    .map(str::to_owned)
            }),
        labels: task
            .get("labels")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter_map(|id| suggestions.labels.iter().find(|label| label.id == id))
            .take(MAX_ROW_LABELS)
            .map(|label| Tag {
                name: label.name.clone(),
                color: label.color.clone(),
            })
            .collect(),
        estimate: task.get("estimate_minutes").and_then(Value::as_u64),
        position: task
            .get("position")
            .and_then(Value::as_f64)
            .unwrap_or_default(),
        completed_at: task
            .get("completed_at")
            .and_then(Value::as_i64)
            .unwrap_or_default(),
    })
}

/// Whether OpenTodo lists the task in its Inbox: it has no project and no
/// schedule. A do-on date, a start date (or Someday), or a time sector places a
/// task outside the Inbox; a deadline, a reminder, or a label alone does not.
pub fn in_inbox(task: &Value) -> bool {
    let present = |key: &str| task.get(key).is_some_and(|value| !value.is_null());
    let text = |key: &str| task.get(key).and_then(Value::as_str).unwrap_or_default();
    task.get("project_id").is_none_or(Value::is_null)
        && !present("due")
        && text("start").is_empty()
        && text("sector").is_empty()
}

fn by_day(a: &Row, b: &Row) -> std::cmp::Ordering {
    // Within a day, timed tasks come first.
    (&a.date, a.time.is_none(), &a.time, a.priority, &a.title).cmp(&(
        &b.date,
        b.time.is_none(),
        &b.time,
        b.priority,
        &b.title,
    ))
}

/// Sorts this user's tasks into the Planner's lists. `day_of` turns a completion
/// instant into a local day.
fn plan(
    response: &Value,
    user_id: &str,
    today: NaiveDate,
    suggestions: &opentodo_api::CaptureSuggestions,
    day_of: impl Fn(i64) -> Option<NaiveDate>,
) -> Result<Sections, String> {
    let tasks = response
        .get("tasks")
        .and_then(Value::as_array)
        .ok_or("The OpenTodo server returned an invalid task list.")?;
    let today_text = today.format("%Y-%m-%d").to_string();
    let counts = child_counts(tasks);
    let mut sections = Sections::default();
    for task in tasks {
        if !is_mine(task, user_id) {
            continue;
        }
        let Some(row) = row(task, suggestions).map(|row| row.counted(&counts)) else {
            continue;
        };
        if row.completed {
            if day_of(row.completed_at) == Some(today) {
                sections.done.push(row);
            }
            continue;
        }
        if in_inbox(task) && !row.subtask {
            sections.inbox.push(row.clone());
        }
        match &row.date {
            Some(date) if *date < today_text => sections.earlier.push(row),
            Some(date) if *date == today_text => sections.due_today.push(row),
            Some(_) => sections.upcoming.push(row),
            None => {}
        }
    }
    sections.planned_minutes = sections
        .earlier
        .iter()
        .chain(&sections.due_today)
        .filter_map(|row| row.estimate)
        .fold(0, u64::saturating_add);
    sections.earlier.sort_by(by_day);
    sections.due_today.sort_by(by_day);
    sections.upcoming.sort_by(by_day);
    sections
        .done
        .sort_by_key(|row| std::cmp::Reverse(row.completed_at));
    sections.inbox.sort_by(|a, b| {
        a.position
            .total_cmp(&b.position)
            .then_with(|| a.title.cmp(&b.title))
    });
    sections.upcoming_total = sections.upcoming.len();
    sections.inbox_total = sections.inbox.len();
    for list in [
        &mut sections.earlier,
        &mut sections.due_today,
        &mut sections.done,
        &mut sections.upcoming,
        &mut sections.inbox,
    ] {
        list.truncate(MAX_ROWS);
    }
    Ok(sections)
}

/// The day of a moment, on this computer.
pub fn local_day(ms: i64) -> Option<NaiveDate> {
    DateTime::from_timestamp_millis(ms).map(|at| at.with_timezone(&Local).date_naive())
}

/// The tasks picked for Today's focus in OpenTodo, in the order they were picked.
/// They need no date and may be assigned to someone else. A repeating task leaves
/// once today's occurrence is done, as in the web app.
pub fn focus_rows(
    closed_list: &Value,
    tasks: &[Value],
    today: NaiveDate,
    suggestions: &opentodo_api::CaptureSuggestions,
    day_of: impl Fn(i64) -> Option<NaiveDate>,
) -> Vec<Row> {
    // A focus of another day is over. The account's day start is not in `GET /me`,
    // so the day changes at midnight here, as in the rest of the Planner.
    if parse_day(closed_list.get("focus_date")) != Some(today) {
        return Vec::new();
    }
    let done_today = |id: &str| {
        tasks.iter().any(|task| {
            task.get("series_id").and_then(Value::as_str) == Some(id)
                && task.get("deleted_at").is_none_or(Value::is_null)
                && task
                    .get("completed_at")
                    .and_then(Value::as_i64)
                    .and_then(&day_of)
                    == Some(today)
        })
    };
    let counts = child_counts(tasks);
    let mut rows: Vec<Row> = Vec::new();
    for id in closed_list
        .get("focus")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
    {
        let found = tasks
            .iter()
            .find(|task| task.get("id").and_then(Value::as_str) == Some(id))
            .and_then(|task| row(task, suggestions))
            .filter(|row| !row.completed && !done_today(&row.id));
        if let Some(row) = found {
            if rows.iter().all(|listed| listed.id != row.id) {
                rows.push(row.counted(&counts));
            }
        }
    }
    rows
}

/// Each workspace's open Inbox tasks and tasks due today or earlier, for the switcher.
fn count_workspaces(
    list: &mut [workspaces::Workspace],
    tasks: &Value,
    suggestions: &opentodo_api::CaptureSuggestions,
    user_id: &str,
    today: NaiveDate,
    day_of: impl Fn(i64) -> Option<NaiveDate> + Copy,
) -> Result<(), String> {
    let default = list
        .first()
        .map(|workspace| workspace.id.clone())
        .unwrap_or_default();
    for workspace in list.iter_mut() {
        let own = workspaces::tasks_where(tasks, suggestions, &default, |id| id == workspace.id);
        let narrowed = workspaces::narrow(suggestions, &workspace.id, &default);
        let sections = plan(&own, user_id, today, &narrowed, day_of)?;
        workspace.inbox = sections.inbox_total;
        workspace.today = sections.earlier.len() + sections.due_today.len();
    }
    Ok(())
}

/// Only tasks the window shows may be opened or changed from it.
pub fn require_listed(app: &AppHandle, account_key: &str, task_id: &str) -> Result<(), String> {
    let state = app.state::<Planner>();
    let listed = state.0.lock().map_err(|_| "Could not read the Planner")?;
    if listed
        .as_ref()
        .is_some_and(|listed| listed.account_key == account_key && listed.ids.contains(task_id))
    {
        Ok(())
    } else {
        Err("Refresh the Planner to open this task.".into())
    }
}

pub fn release(app: &AppHandle) {
    crate::lookup::release();
    if let Ok(mut listed) = app.state::<Planner>().0.lock() {
        *listed = None;
    };
}

/// Tells a Planner in view that tasks or the timer may have changed.
pub fn notify(app: &AppHandle) {
    for label in ["capture", crate::planner_window::LABEL] {
        if let Some(window) = app.get_webview_window(label) {
            if window.is_visible().unwrap_or(false) {
                let _ =
                    window.eval("window.dispatchEvent(new Event('buddy-for-opentodo-planner'));");
            }
        }
    }
}

/// Who the tasks of a view are assigned to, by name. Someone whose project cannot be
/// read is listed without one.
async fn named_people(
    account: &crate::ActiveAccount,
    token: &str,
    tasks: &Value,
) -> Vec<(String, String)> {
    let mut reads = tokio::task::JoinSet::new();
    for project in views::shared_projects(tasks, &account.user_id) {
        let (origin, token) = (account.server_origin.clone(), token.to_owned());
        reads.spawn(
            async move { opentodo_api::list_project_members(&origin, &token, &project).await },
        );
    }
    let mut people = Vec::new();
    while let Some(read) = reads.join_next().await {
        if let Ok(Ok(members)) = read {
            people.extend(
                task_view::people(&members, &account.user_id)
                    .into_iter()
                    .map(|person| (person.id, person.name)),
            );
        }
    }
    people
}

#[tauri::command]
pub async fn planner_load(
    app: AppHandle,
    window: WebviewWindow,
    from: Option<String>,
    to: Option<String>,
    list: Option<lists::ListRef>,
    workspace: Option<String>,
    fresh: Option<bool>,
) -> Result<PlannerData, String> {
    desktop::require_task_window(&window)?;
    if fresh == Some(true) {
        name_cache::forget();
    }
    let range = match (from, to) {
        (Some(from), Some(to)) => Some(calendar::Range::parse(&from, &to)?),
        _ => None,
    };
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let sectioned = list
        .as_ref()
        .is_some_and(|list| list.kind == lists::Kind::Project);
    let viewed = list
        .as_ref()
        .filter(|list| list.kind == lists::Kind::View)
        .map(|list| list.id.clone());
    let started = std::time::Instant::now();
    let (everything, all_suggestions, headings, workspace_list, view_list, view_tasks) = tokio::try_join!(
        opentodo_api::list_tasks(&account.server_origin, &token),
        opentodo_api::list_capture_suggestions(&account.server_origin, &token),
        async {
            match opentodo_api::list_sections(&account.server_origin, &token).await {
                Ok(sections) => Ok(Some(sections)),
                // The Inbox can do without its headings; a project cannot.
                Err(problem) if sectioned => Err(problem),
                Err(_) => Ok(None),
            }
        },
        async {
            Ok::<_, String>(opentodo_api::list_workspaces(&account.server_origin, &token).await)
        },
        async {
            match opentodo_api::list_views(&account.server_origin, &token).await {
                Ok(views) => Ok(views),
                // The other lists can do without the views; an open view cannot.
                Err(problem) if viewed.is_some() => Err(problem),
                Err(_) => Ok(Value::Null),
            }
        },
        async {
            // Judged below, once it is known whether the view still exists.
            Ok::<_, String>(match &viewed {
                Some(id) => {
                    Some(opentodo_api::list_view_tasks(&account.server_origin, &token, id).await)
                }
                None => None,
            })
        },
    )?;
    let all_suggestions = if name_cache::covers(&everything) {
        all_suggestions
    } else {
        name_cache::forget();
        opentodo_api::list_capture_suggestions(&account.server_origin, &token).await?
    };
    let first_round = started.elapsed();
    let today = Local::now().date_naive();
    let day_of = local_day;
    let mut workspace_list = workspaces::parse(&workspace_list);
    let scope = workspaces::scope(&workspace_list, workspace.as_deref());
    let mut view_list = views::parse(&view_list);
    view_list.retain(|view| workspaces::holds(&scope, &workspace_list, view.workspace_id.as_ref()));
    let view = match view_tasks {
        Some(tasks) => {
            let view = view_list
                .iter()
                .find(|view| Some(&view.id) == viewed.as_ref())
                .ok_or("This view is no longer available.")?;
            let tasks = tasks.map_err(views::refusal)?;
            let people = if view.group_by == views::GroupBy::Assignee {
                named_people(&account, &token, &tasks).await
            } else {
                Vec::new()
            };
            let context = views::Context {
                suggestions: &all_suggestions,
                workspaces: &workspace_list,
                people: &people,
                counts: &child_counts(lists::tasks(&everything)?),
                me: &account.user_id,
                today,
            };
            Some(views::list(&tasks, view, &context)?)
        }
        None => None,
    };
    if scope != workspaces::Scope::Everything {
        count_workspaces(
            &mut workspace_list,
            &everything,
            &all_suggestions,
            &account.user_id,
            today,
            day_of,
        )?;
    } else {
        workspace_list.clear();
    }
    let workspaces::Scoped {
        tasks,
        suggestions,
        calendar_tasks,
    } = workspaces::apply(everything, all_suggestions, &workspace_list, &scope);
    let mut sections = plan(&tasks, &account.user_id, today, &suggestions, day_of)?;
    let timed = calendar_tasks.as_ref().unwrap_or(&tasks);
    let schedule = calendar::load_today(
        &account.server_origin,
        &token,
        &account.user_id,
        today,
        timed,
        &suggestions,
    );
    let ranged = async {
        match range {
            Some(range) => Some(
                calendar::load(
                    &account.server_origin,
                    &token,
                    &account.user_id,
                    range,
                    today,
                    timed,
                    &suggestions,
                )
                .await,
            ),
            None => None,
        }
    };
    let me = opentodo_api::me(&account.server_origin, &token);
    let (schedule, calendar, me) = tokio::join!(schedule, ranged, me);
    // Without it, Today has no focus and the window keeps the favourites it had.
    let account_read = me.is_ok();
    let me = me.unwrap_or_default();
    sections.focus = focus_rows(
        &me["closed_list"],
        lists::tasks(&tasks)?,
        today,
        &suggestions,
        day_of,
    );
    if opentodo_api::timing_enabled() {
        eprintln!(
            "[timing] planner_load: first round {} ms, calendar round {} ms, total {} ms",
            first_round.as_millis(),
            (started.elapsed() - first_round).as_millis(),
            started.elapsed().as_millis()
        );
    }
    let counts = lists::counts(&tasks, today, &suggestions)?;
    let list = list
        .filter(|_| view.is_none())
        .map(|wanted| {
            lists::list(
                &tasks,
                headings.as_ref(),
                &wanted,
                &account.user_id,
                today,
                &suggestions,
            )
        })
        .transpose()?
        .or(view);
    let current = app.state::<AppState>().require_active_account()?;
    if current.key() != account.key() {
        return Err("The account changed. Refresh the Planner.".into());
    }
    let ids = [
        &sections.focus,
        &sections.earlier,
        &sections.due_today,
        &sections.done,
        &sections.upcoming,
        &sections.inbox,
    ]
    .into_iter()
    .flatten()
    .map(|row| row.id.clone())
    .chain(calendar.iter().flat_map(calendar::Calendar::task_ids))
    .chain(list.iter().flat_map(lists::List::task_ids))
    .collect();
    *app.state::<Planner>()
        .0
        .lock()
        .map_err(|_| "Could not prepare the Planner")? = Some(Listed {
        account_key: account.key(),
        ids,
    });
    Ok(PlannerData {
        today: today.format("%Y-%m-%d").to_string(),
        inbox_sections: inbox_headings(headings.as_ref()),
        sections,
        suggestions,
        timer: timer::current(&app),
        calendar,
        counts,
        list,
        favourites: views::favourites(&me["favourites"], &view_list),
        account_read,
        views: view_list,
        schedule,
        workspaces: workspace_list,
        workspace: scope.name().to_owned(),
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_task_belongs_to_each_of_its_people() {
        let task = json!({ "assignee_id": "ana", "co_assignees": ["me", "ana", "bob"] });
        assert_eq!(super::assignees(&task), ["ana", "me", "bob"]);
        assert!(super::is_mine(&task, "me"));
        assert!(!super::is_mine(&task, "cleo"));
        // The first person was taken off by an app that knows only one.
        let left = json!({ "assignee_id": null, "co_assignees": ["bob"] });
        assert!(super::is_mine(&left, "bob") && !super::is_mine(&left, "me"));
        assert!(super::is_mine(&json!({ "assignee_id": null }), "me"));
        assert!(!super::is_mine(&json!({ "assignee_id": "ana" }), "me"));
    }

    #[test]
    fn counts_direct_subtasks_and_skips_deleted_ones() {
        let tasks = vec![
            json!({ "id": "p" }),
            json!({ "id": "a", "parent_id": "p", "completed_at": 5 }),
            json!({ "id": "b", "parent_id": "p" }),
            json!({ "id": "gone", "parent_id": "p", "deleted_at": 9 }),
            json!({ "id": "deep", "parent_id": "b", "completed_at": 7 }),
        ];
        let counts = super::child_counts(&tasks);
        assert_eq!(counts["p"], super::Progress { done: 1, total: 2 });
        assert_eq!(counts["b"], super::Progress { done: 1, total: 1 });
        assert!(!counts.contains_key("a"));
    }

    use chrono::NaiveDate;
    use serde_json::json;

    use super::{focus_rows, plan, Row};
    use crate::opentodo_api::{CaptureProjectSuggestion, CaptureSuggestions};

    #[test]
    fn names_every_inbox_section_and_no_project_section() {
        let sections = json!({ "sections": [
            { "id": "home", "name": "Home", "project_id": "", "position": 2 },
            { "id": "work", "name": "Work", "project_id": "", "position": 1 },
            { "id": "empty", "name": "Empty", "project_id": "" },
            { "id": "theirs", "name": "Project section", "project_id": "p1" },
        ] });
        let names: Vec<String> = super::inbox_headings(Some(&sections))
            .into_iter()
            .map(|heading| heading.name)
            .collect();
        assert_eq!(names, ["Empty", "Work", "Home"]);
        assert!(super::inbox_headings(None).is_empty());
    }

    #[test]
    fn a_task_is_in_the_inbox_until_it_has_a_project_or_a_schedule() {
        use super::in_inbox;
        assert!(in_inbox(&json!({ "id": "a" })));
        assert!(in_inbox(
            &json!({ "id": "a", "project_id": null, "due": null, "start": "", "sector": "" })
        ));
        // A deadline alone does not place a task.
        assert!(in_inbox(&json!({ "id": "a", "deadline": "2026-12-20" })));
        assert!(!in_inbox(&json!({ "id": "a", "project_id": "p1" })));
        assert!(!in_inbox(
            &json!({ "id": "a", "due": { "date": "2026-12-15", "time": "17:00" } })
        ));
        assert!(!in_inbox(&json!({ "id": "a", "start": "2026-12-20" })));
        assert!(!in_inbox(&json!({ "id": "a", "start": "someday" })));
        assert!(!in_inbox(&json!({ "id": "a", "sector": "2026-W51" })));
    }

    #[test]
    fn sorts_tasks_into_the_planner_lists() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 4).unwrap();
        let suggestions = CaptureSuggestions {
            projects: vec![CaptureProjectSuggestion {
                id: "p1".into(),
                name: "Work".into(),
                parent_id: None,
                color: None,
                workspace_id: None,
            }],
            labels: Vec::new(),
        };
        let list = json!({ "tasks": [
            { "id": "late", "title": "Late", "project_id": "p1", "due": { "date": "2026-12-01" }, "estimate_minutes": 30 },
            { "id": "now", "title": "Now", "due": { "date": "2026-12-04", "time": "09:00" }, "estimate_minutes": 15 },
            { "id": "soon", "title": "Soon", "project_id": "p1", "deadline": "2026-12-09" },
            { "id": "someday", "title": "Someday", "position": 2.0 },
            { "id": "first", "title": "Zed", "position": 1.0 },
            { "id": "child", "title": "Child", "parent_id": "first" },
            { "id": "done", "title": "Done", "completed_at": 4 },
            { "id": "before", "title": "Done before", "completed_at": 3 },
            { "id": "theirs", "title": "Theirs", "assignee_id": "other" },
            { "id": "hidden", "title": "Archived project", "project_id": "gone" },
        ] });
        let sections = plan(&list, "me", today, &suggestions, |ms| {
            Some(if ms == 4 { today } else { today.pred_opt()? })
        })
        .unwrap();
        let ids = |rows: &[Row]| rows.iter().map(|row| row.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&sections.earlier), ["late"]);
        assert_eq!(ids(&sections.due_today), ["now"]);
        assert_eq!(ids(&sections.upcoming), ["soon"]);
        assert_eq!(ids(&sections.done), ["done"]);
        // "now" has a do-on date, so it is planned and not in the Inbox.
        assert_eq!(ids(&sections.inbox), ["first", "someday"]);
        assert_eq!(sections.planned_minutes, 45);
    }

    #[test]
    fn shows_the_focus_picked_for_today() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 4).unwrap();
        let suggestions = CaptureSuggestions {
            projects: Vec::new(),
            labels: Vec::new(),
        };
        let list = json!([
            { "id": "late", "title": "Late", "due": { "date": "2026-12-01" } },
            { "id": "someday", "title": "Someday" },
            { "id": "theirs", "title": "Theirs", "assignee_id": "other" },
            { "id": "done", "title": "Done", "completed_at": 4 },
            { "id": "gone", "title": "Gone", "deleted_at": 4 },
            { "id": "hidden", "title": "Archived project", "project_id": "archived" },
            { "id": "water", "title": "Water", "recurrence": "every day" },
            { "id": "water-1", "title": "Water", "series_id": "water", "completed_at": 4 },
            { "id": "read", "title": "Read", "recurrence": "every day" },
            { "id": "read-1", "title": "Read", "series_id": "read", "completed_at": 3 },
            { "id": "read-2", "title": "Read", "series_id": "read", "completed_at": 4, "deleted_at": 5 },
        ]);
        let focus = |closed_list: serde_json::Value| {
            focus_rows(
                &closed_list,
                list.as_array().unwrap(),
                today,
                &suggestions,
                |ms| Some(if ms == 4 { today } else { today.pred_opt()? }),
            )
            .into_iter()
            .map(|row| row.id)
            .collect::<Vec<_>>()
        };
        let picked = |ids: &str| focus(json!({ "focus_date": "2026-12-04", "focus": ids }));
        // In the order they were picked, with or without a date.
        assert_eq!(
            picked("theirs, someday,late"),
            ["theirs", "someday", "late"]
        );
        assert_eq!(picked("late,late"), ["late"]);
        // What is done, deleted, out of sight, or unknown leaves.
        assert!(picked("done,gone,hidden,unknown").is_empty());
        // So does a repeating task once today's occurrence is done.
        assert_eq!(picked("water,read"), ["read"]);
        assert!(picked("").is_empty());
        // Yesterday's focus is over, and an older server sends none.
        assert!(focus(json!({ "focus_date": "2026-12-03", "focus": "late" })).is_empty());
        assert!(focus(json!({ "focus_date": "", "focus": "" })).is_empty());
        assert!(focus(serde_json::Value::Null).is_empty());
    }
}
