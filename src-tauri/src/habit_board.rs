//! The Habits screen: today's progress of each habit, and logging or correcting a
//! day. The server computes every state and number; nothing is stored here.

use std::sync::Mutex;

use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, desktop, opentodo_api, tray_tasks, vault, AppState};

/// Each listed habit costs one more request for its days.
const MAX_HABITS: usize = 40;
const AT_ONCE: usize = 6;
const DAYS_SHOWN: u64 = 14;
const MAX_AMOUNT: f64 = 1_000_000.0;
pub(crate) const MAX_NOTE_CHARS: usize = 500;

/// The account and habits last listed: only those can be written.
static LISTED: Mutex<Option<(String, Vec<String>)>> = Mutex::new(None);

#[derive(Debug, Serialize)]
pub struct Day {
    pub(crate) date: String,
    pub(crate) state: String,
    pub(crate) amount: Option<f64>,
    /// What the user wrote about the day.
    pub(crate) note: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Habit {
    pub(crate) id: String,
    pub(crate) title: String,
    unit: String,
    project_id: Option<String>,
    /// The day's goal, for a habit counted by amount.
    amount: Option<f64>,
    step: Option<f64>,
    today_amount: Option<f64>,
    /// The date of the occurrence that is open.
    current: Option<String>,
    pending: bool,
    /// Check-ins wanted per `period`, and how many it holds.
    target: Option<u64>,
    period: Option<String>,
    kept: u64,
    /// The scheduled days the server counts `kept` over.
    kept_of: u64,
    /// 0 to 100.
    strength: u64,
    streak: u64,
    best_streak: u64,
    at_risk: bool,
    back_on_track: bool,
    /// `morning`, `afternoon`, `evening`, or none.
    day_part: String,
    /// How it repeats, as OpenTodo words it.
    rule: Option<String>,
    tiny: Option<String>,
    anchor: Option<String>,
    /// When it graduated, in milliseconds.
    graduated_at: Option<i64>,
    /// Its own colour, or none for the automatic one.
    color: String,
    pub(crate) days: Vec<Day>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    today: String,
    habits: Vec<Habit>,
    graduated: Vec<Habit>,
    /// Habits beyond the number shown here.
    more: usize,
}

pub fn forget() {
    if let Ok(mut listed) = LISTED.lock() {
        *listed = None;
    }
}

/// Whether `habit_id` is among the habits last listed for this account.
pub(crate) fn require_listed(account_key: &str, habit_id: &str) -> Result<(), String> {
    LISTED
        .lock()
        .map_err(|_| "Could not read the habits.")?
        .as_ref()
        .is_some_and(|(owner, ids)| owner == account_key && ids.iter().any(|id| id == habit_id))
        .then_some(())
        .ok_or_else(|| "This habit is no longer listed. Refresh the Planner.".to_owned())
}

/// Remembers the habits just shown, so that only they can be written.
pub(crate) fn remember(account_key: String, ids: Vec<String>) -> Result<(), String> {
    *LISTED.lock().map_err(|_| "Could not read the habits.")? = Some((account_key, ids));
    Ok(())
}

pub(crate) fn habit(raw: &Value) -> Option<Habit> {
    let text = |value: Option<&Value>| value.and_then(Value::as_str).map(str::to_owned);
    let written = |key: &str| text(raw.get("untrusted_text").and_then(|words| words.get(key)));
    let positive = |key: &str| raw.get(key).and_then(Value::as_f64).filter(|n| *n > 0.0);
    let amount = positive("amount");
    Some(Habit {
        id: text(raw.get("id")).filter(|id| opentodo_api::valid_path_id(id))?,
        title: written("title")?,
        unit: written("unit").unwrap_or_default(),
        project_id: text(raw.get("project_id")),
        amount,
        step: amount.map(|_| positive("step").unwrap_or(1.0)),
        today_amount: amount.map(|_| positive("today_amount").unwrap_or(0.0)),
        current: text(raw.get("current_date")),
        pending: raw.get("pending") == Some(&Value::Bool(true)),
        target: raw.get("target").and_then(Value::as_u64).filter(|n| *n > 0),
        period: text(raw.get("period")),
        kept: raw.get("kept").and_then(Value::as_u64).unwrap_or(0),
        kept_of: raw.get("kept_of").and_then(Value::as_u64).unwrap_or(0),
        strength: raw
            .get("strength")
            .and_then(Value::as_f64)
            .map_or(0, |strength| strength.clamp(0.0, 100.0).round() as u64),
        streak: raw.get("streak").and_then(Value::as_u64).unwrap_or(0),
        best_streak: raw.get("best_streak").and_then(Value::as_u64).unwrap_or(0),
        at_risk: raw.get("at_risk") == Some(&Value::Bool(true)),
        back_on_track: raw.get("back_on_track") == Some(&Value::Bool(true)),
        day_part: text(raw.get("day_part"))
            .filter(|part| matches!(part.as_str(), "morning" | "afternoon" | "evening"))
            .unwrap_or_default(),
        rule: text(raw.get("rule")).filter(|rule| !rule.is_empty()),
        tiny: written("tiny").filter(|words| !words.is_empty()),
        anchor: written("anchor").filter(|words| !words.is_empty()),
        graduated_at: raw.get("graduated_at").and_then(Value::as_i64),
        color: String::new(),
        days: Vec::new(),
    })
}

/// The scheduled days of one habit, as the server lists them: newest first.
pub(crate) fn days(response: &Value, most: usize) -> Vec<Day> {
    response
        .get("days")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(most)
        .filter_map(|day| {
            Some(Day {
                date: day.get("date")?.as_str()?.to_owned(),
                state: day.get("state")?.as_str()?.to_owned(),
                amount: day.get("amount").and_then(Value::as_f64),
                note: day
                    .get("untrusted_text")
                    .and_then(|words| words.get("note"))
                    .and_then(Value::as_str)
                    .filter(|note| !note.is_empty())
                    .map(|note| note.chars().take(MAX_NOTE_CHARS).collect()),
            })
        })
        .collect()
}

fn date(value: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .ok()
        .filter(|_| value.len() == 10)
        .ok_or_else(|| "That is not a date.".to_owned())
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
pub enum Entry {
    Done,
    /// The two-minute version, which still counts.
    Tiny,
    Skipped,
    Clear,
    /// Adds to the day's amount.
    Add(f64),
    /// Sets the day's total.
    Set(f64),
}

fn body(day: &str, entry: &Entry, note: Option<&str>) -> Result<Value, String> {
    date(day)?;
    let amount = |value: f64, least: f64| {
        (value.is_finite() && value >= least && value <= MAX_AMOUNT)
            .then_some(value)
            .ok_or_else(|| "Enter an amount, such as 2 or 0.5.".to_owned())
    };
    let mut body = match *entry {
        Entry::Done => json!({ "state": "done" }),
        Entry::Tiny => json!({ "state": "tiny" }),
        Entry::Skipped => json!({ "state": "skipped" }),
        Entry::Clear => json!({ "state": "clear" }),
        Entry::Add(value) => json!({ "amount": amount(value, 0.001)? }),
        Entry::Set(value) => json!({ "set_amount": amount(value, 0.0)? }),
    };
    body["date"] = day.into();
    if let Some(note) = note.map(str::trim).filter(|note| !note.is_empty()) {
        if note.chars().count() > MAX_NOTE_CHARS || matches!(entry, Entry::Add(_) | Entry::Set(_)) {
            return Err("A note can have at most 500 characters, and goes with a check-in.".into());
        }
        body["note"] = note.into();
    }
    Ok(body)
}

/// Takes the words of a habit from its task: of an encrypted account, the habits
/// routes can say only that there are some.
pub(crate) fn read_words(habit: &mut Habit, task: &Value) {
    let text = |key: &str| task.get(key).and_then(Value::as_str).map(str::to_owned);
    let words = |key: &str| text(key).filter(|words| !words.is_empty());
    habit.title = text("title").unwrap_or_default();
    habit.unit = text("habit_unit").unwrap_or_default();
    habit.tiny = words("habit_tiny");
    habit.anchor = words("habit_anchor");
}

/// The own colour of each habit that has one, by id.
fn habit_colors(tasks: &Value) -> std::collections::HashMap<String, String> {
    tasks
        .get("tasks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|task| {
            let color = task.get("habit_color")?.as_str()?;
            let valid = color.len() == 7
                && color.starts_with('#')
                && color[1..].bytes().all(|byte| byte.is_ascii_hexdigit());
            Some((task.get("id")?.as_str()?.to_owned(), color.to_owned())).filter(|_| valid)
        })
        .collect()
}

#[tauri::command]
pub async fn habit_board(app: AppHandle, window: WebviewWindow) -> Result<Board, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    // Without a zone the server may count another day as today.
    let zone = iana_time_zone::get_timezone().ok();
    let list =
        opentodo_api::list_habits(&account.server_origin, &token, zone.as_deref(), false).await?;
    let ended =
        opentodo_api::list_habits(&account.server_origin, &token, zone.as_deref(), true).await;
    // The graduated ones are a courtesy: a server that refuses the filter shows none.
    let graduated: Vec<Habit> = ended
        .ok()
        .and_then(|ended| ended.get("habits").and_then(Value::as_array).cloned())
        .into_iter()
        .flatten()
        .filter_map(|raw| habit(&raw))
        .take(MAX_HABITS)
        .collect();
    let today = list
        .get("today")
        .and_then(Value::as_str)
        .ok_or("The server sent no habits list.")?
        .to_owned();
    let all: Vec<Habit> = list
        .get("habits")
        .and_then(Value::as_array)
        .ok_or("The server sent no habits list.")?
        .iter()
        .filter_map(habit)
        .collect();
    let more = all.len().saturating_sub(MAX_HABITS);
    let mut habits: Vec<Habit> = all.into_iter().take(MAX_HABITS).collect();
    let mut graduated = graduated;
    // The list carries no colour, so one read of the tasks gives each habit its own.
    if let Ok(tasks) = opentodo_api::list_tasks(&account.server_origin, &token).await {
        let colors = habit_colors(&tasks);
        for habit in habits.iter_mut().chain(graduated.iter_mut()) {
            habit.color = colors.get(&habit.id).cloned().unwrap_or_default();
        }
        if vault::is_encrypted() {
            let tasks = tasks.get("tasks").and_then(Value::as_array);
            for task in tasks.into_iter().flatten() {
                let id = task.get("id").and_then(Value::as_str);
                for habit in habits.iter_mut().chain(graduated.iter_mut()) {
                    if id == Some(habit.id.as_str()) {
                        read_words(habit, task);
                    }
                }
            }
        }
    }
    let from = date(&today)?
        .checked_sub_days(Days::new(DAYS_SHOWN - 1))
        .ok_or("That is not a date.")?
        .format("%Y-%m-%d")
        .to_string();
    for chunk in habits.chunks_mut(AT_ONCE) {
        let reads: Vec<_> = chunk
            .iter()
            .map(|habit| {
                let (origin, token) = (account.server_origin.clone(), token.clone());
                let (id, from, to) = (habit.id.clone(), from.clone(), today.clone());
                let zone = zone.clone();
                tauri::async_runtime::spawn(async move {
                    opentodo_api::get_habit(&origin, &token, &id, &from, &to, zone.as_deref()).await
                })
            })
            .collect();
        for (habit, read) in chunk.iter_mut().zip(reads) {
            let response = read.await.map_err(|_| "Could not read the habits.")??;
            habit.days = days(&response, DAYS_SHOWN as usize);
        }
    }
    remember(
        account.key(),
        habits
            .iter()
            .chain(&graduated)
            .map(|habit| habit.id.clone())
            .collect(),
    )?;
    Ok(Board {
        today,
        habits,
        graduated,
        more,
    })
}

#[tauri::command]
pub async fn log_habit_day(
    app: AppHandle,
    window: WebviewWindow,
    habit_id: String,
    day: String,
    entry: Entry,
    note: Option<String>,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let mut body = body(&day, &entry, note.as_deref())?;
    let account = app.state::<AppState>().require_active_account()?;
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the habits.")?
        .as_ref()
        .is_some_and(|(owner, ids)| *owner == account.key() && ids.contains(&habit_id));
    if !listed {
        return Err("This habit is no longer listed. Refresh the Planner.".into());
    }
    if let Ok(zone) = iana_time_zone::get_timezone() {
        body["timezone"] = zone.into();
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::log_habit(&account.server_origin, &token, &habit_id, &body).await?;
    tray_tasks::wake(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_the_server_says_of_a_habit() {
        let water = habit(&json!({
            "id": "h1", "current_date": "2026-12-07", "pending": true, "amount": 8,
            "today_amount": 3, "untrusted_text": { "title": "Water", "unit": "glasses" }
        }))
        .unwrap();
        assert_eq!((water.step, water.today_amount), (Some(1.0), Some(3.0)));
        let run = habit(&json!({
            "id": "h2", "target": 3, "period": "week", "kept": 2,
            "untrusted_text": { "title": "Run" }
        }))
        .unwrap();
        assert_eq!(
            (run.amount, run.step, run.target, run.kept),
            (None, None, Some(3), 2)
        );
        assert!(habit(&json!({ "id": "../x", "untrusted_text": { "title": "x" } })).is_none());
        let found = days(
            &json!({ "days": [
                { "date": "2026-12-07", "state": "partial", "amount": 3 }, { "date": "2026-12-06" }
            ] }),
            14,
        );
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].amount, Some(3.0));
    }

    #[test]
    fn keeps_only_palette_colours() {
        let colors = habit_colors(&json!({ "tasks": [
            { "id": "a", "habit_color": "#22c55e" },
            { "id": "b", "habit_color": "" },
            { "id": "c", "habit_color": "red" },
            { "id": "d" },
        ] }));
        assert_eq!(colors.len(), 1);
        assert_eq!(colors["a"], "#22c55e");
    }

    #[test]
    fn writes_one_documented_field_for_a_day() {
        let day = "2026-12-07";
        assert_eq!(
            body(day, &Entry::Done, None).unwrap(),
            json!({ "state": "done", "date": day })
        );
        let entry: Entry = serde_json::from_value(json!({ "kind": "add", "value": 2 })).unwrap();
        assert_eq!(
            body(day, &entry, None).unwrap(),
            json!({ "amount": 2.0, "date": day })
        );
        assert_eq!(
            body(day, &Entry::Set(0.0), None).unwrap(),
            json!({ "set_amount": 0.0, "date": day })
        );
        assert!(body(day, &Entry::Add(0.0), None).is_err());
        assert!(body(day, &Entry::Set(f64::NAN), None).is_err());
        assert!(body("tomorrow", &Entry::Done, None).is_err());
    }
}
