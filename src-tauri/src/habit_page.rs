//! A habit's page, and making, changing, graduating, and deleting habits. The
//! server computes every number and day state; a repeat rule is OpenTodo's reading
//! of words, never built here.

use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{
    account, desktop,
    habit_board::{self, Day, Habit},
    opentodo_api, tray_tasks, vault, AppState,
};

/// A year of days and a little ahead, within the 400 days the server allows.
const DAYS_BEHIND: u64 = 370;
const DAYS_AHEAD: u64 = 28;
const MAX_DAYS: usize = 400;
const MAX_TITLE_CHARS: usize = 500;
const MAX_PHRASE_CHARS: usize = 200;
const MAX_UNIT_CHARS: usize = 40;
const MAX_AMOUNT: f64 = 1_000_000.0;
const NOT_A_RULE: &str =
    "OpenTodo did not read that as a repeat. Try “every weekday” or “every 2 weeks”.";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    title: String,
    rule: Option<String>,
    day_part: String,
    tiny: String,
    anchor: String,
    /// A palette colour, or none for the automatic one.
    color: String,
    target: u64,
    period: String,
    amount: f64,
    step: f64,
    unit: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    habit: Habit,
    /// Newest first.
    days: Vec<Day>,
    settings: Settings,
}

fn settings(task: &Value) -> Settings {
    let text = |key: &str| {
        task.get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let number = |key: &str| task.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    let evening = task.get("evening") == Some(&Value::Bool(true));
    let part = text("day_part");
    Settings {
        title: text("title"),
        rule: Some(text("recurrence")).filter(|rule| !rule.is_empty()),
        day_part: if evening {
            "evening".into()
        } else if part == "morning" || part == "afternoon" {
            part
        } else {
            String::new()
        },
        tiny: text("habit_tiny"),
        anchor: text("habit_anchor"),
        color: text("habit_color"),
        target: number("habit_target").max(0.0) as u64,
        period: text("habit_period"),
        amount: number("habit_amount").max(0.0),
        step: number("habit_step").max(0.0),
        unit: text("habit_unit"),
    }
}

fn date(value: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .ok()
        .filter(|_| value.len() == 10)
        .ok_or_else(|| "That is not a date.".to_owned())
}

/// One habit with its year of days and the settings its form shows.
#[tauri::command]
pub async fn habit_page(
    app: AppHandle,
    window: WebviewWindow,
    habit_id: String,
    today: String,
) -> Result<Page, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    habit_board::require_listed(&account.key(), &habit_id)?;
    let today = date(&today)?;
    let from = today
        .checked_sub_days(Days::new(DAYS_BEHIND))
        .ok_or("That is not a date.")?;
    let to = today
        .checked_add_days(Days::new(DAYS_AHEAD))
        .ok_or("That is not a date.")?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let zone = iana_time_zone::get_timezone().ok();
    let read = opentodo_api::get_habit(
        &account.server_origin,
        &token,
        &habit_id,
        &from.format("%Y-%m-%d").to_string(),
        &to.format("%Y-%m-%d").to_string(),
        zone.as_deref(),
    )
    .await?;
    let task = opentodo_api::get_task(&account.server_origin, &token, &habit_id).await?;
    let raw = read.get("habit").unwrap_or(&read);
    let mut habit = habit_board::habit(raw).ok_or("The server sent no such habit.")?;
    if vault::is_encrypted() {
        habit_board::read_words(&mut habit, &task);
    }
    Ok(Page {
        habit,
        days: habit_board::days(&read, MAX_DAYS),
        settings: settings(&task),
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    title: String,
    /// How often, in words OpenTodo reads: "every weekday".
    rule: Option<String>,
    day_part: String,
    tiny: String,
    anchor: String,
    color: String,
    /// Check-ins wanted per `period` (`week` or `month`); none for fixed days.
    target: u64,
    period: String,
    /// A daily goal counted in `unit`, and the step one press adds.
    amount: f64,
    step: f64,
    unit: String,
}

fn valid_color(color: &str) -> bool {
    color.is_empty()
        || (color.len() == 7
            && color.starts_with('#')
            && color[1..].bytes().all(|byte| byte.is_ascii_hexdigit()))
}

/// The fields a draft writes, without the repeat rule.
fn fields(draft: &Draft) -> Result<Value, String> {
    let title = draft.title.trim();
    if title.is_empty() || title.chars().count() > MAX_TITLE_CHARS {
        return Err("Give the habit a title of up to 500 characters.".into());
    }
    for phrase in [&draft.tiny, &draft.anchor] {
        if phrase.chars().count() > MAX_PHRASE_CHARS {
            return Err("The tiny version and the routine can have at most 200 characters.".into());
        }
    }
    if draft.unit.chars().count() > MAX_UNIT_CHARS {
        return Err("A unit can have at most 40 characters.".into());
    }
    if !valid_color(&draft.color) {
        return Err("Choose a colour from the palette.".into());
    }
    if draft.target > 31 || !matches!(draft.period.as_str(), "" | "week" | "month") {
        return Err("A target is up to 31 check-ins a week or a month.".into());
    }
    if (draft.target > 0) == draft.period.is_empty() {
        return Err("Choose whether the target is per week or per month.".into());
    }
    let goal = |value: f64| value.is_finite() && (0.0..=MAX_AMOUNT).contains(&value);
    if !goal(draft.amount) || !goal(draft.step) || (draft.amount > 0.0 && draft.step <= 0.0) {
        return Err("Enter an amount and a step, such as 8 and 1.".into());
    }
    let (part, evening) = match draft.day_part.as_str() {
        "" => (Value::Null, false),
        "morning" | "afternoon" => (json!(draft.day_part), false),
        "evening" => (Value::Null, true),
        _ => return Err("Choose Morning, Afternoon, or Evening.".into()),
    };
    Ok(json!({
        "title": title,
        "habit": true,
        "day_part": part,
        "evening": evening,
        "habit_tiny": draft.tiny.trim(),
        "habit_anchor": draft.anchor.trim(),
        "habit_color": draft.color,
        "habit_target": draft.target,
        "habit_period": draft.period,
        "habit_amount": draft.amount,
        "habit_step": draft.step,
        "habit_unit": draft.unit.trim(),
    }))
}

/// The rule and first day from OpenTodo's reading of `words`.
fn rule_fields(parsed: &Value) -> Result<Value, String> {
    let fields = parsed.get("fields");
    let rule = fields
        .and_then(|fields| fields.get("recurrence"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|rule| !rule.is_empty() && rule.chars().count() <= 500)
        .ok_or_else(|| NOT_A_RULE.to_owned())?;
    let mut written = json!({ "recurrence": rule });
    if let Some(due) = fields
        .and_then(|fields| fields.get("due"))
        .filter(|due| due.is_object())
    {
        written["due"] = due.clone();
    }
    Ok(written)
}

async fn read_rule(origin: &str, token: &str, words: &str) -> Result<Value, String> {
    if words.trim().is_empty() || words.chars().count() > MAX_PHRASE_CHARS {
        return Err(NOT_A_RULE.into());
    }
    let parsed = opentodo_api::parse_quick_add(origin, token, &format!("task {words}")).await?;
    rule_fields(&parsed)
}

/// How OpenTodo reads the words of a repeat, so that the form can say so.
#[tauri::command]
pub async fn habit_rule(
    app: AppHandle,
    window: WebviewWindow,
    words: String,
) -> Result<String, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let read = read_rule(&account.server_origin, &token, &words).await?;
    Ok(read
        .get("recurrence")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned())
}

/// Makes a habit, or changes the one given. Returns its id.
#[tauri::command]
pub async fn save_habit(
    app: AppHandle,
    window: WebviewWindow,
    habit_id: Option<String>,
    draft: Draft,
    idempotency_key: String,
) -> Result<String, String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let mut written = fields(&draft)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let words = draft
        .rule
        .as_deref()
        .map(str::trim)
        .filter(|words| !words.is_empty());
    let id = match habit_id {
        None => {
            // A target needs no days of its own, and a habit with no rule repeats daily.
            let words = if draft.target > 0 {
                Some("every day")
            } else {
                words
            };
            let rule =
                read_rule(&account.server_origin, &token, words.unwrap_or("every day")).await?;
            if let Some((written, rule)) = written.as_object_mut().zip(rule.as_object()) {
                written.extend(rule.clone());
            }
            opentodo_api::create_task_from_fields(
                &account.server_origin,
                &token,
                &written,
                &idempotency_key,
            )
            .await?
        }
        Some(id) => {
            habit_board::require_listed(&account.key(), &id)?;
            let current = opentodo_api::get_task(&account.server_origin, &token, &id).await?;
            let now = current
                .get("recurrence")
                .and_then(Value::as_str)
                .unwrap_or_default();
            // Only words that differ from the rule it has are read again.
            if let Some(words) = words.filter(|words| !words.eq_ignore_ascii_case(now)) {
                let rule = read_rule(&account.server_origin, &token, words).await?;
                let had_due = current.get("due").is_some_and(Value::is_object);
                if let Some(written) = written.as_object_mut() {
                    for (key, value) in rule.as_object().into_iter().flatten() {
                        // A series that already has a day keeps it.
                        if key != "due" || !had_due {
                            written.insert(key.clone(), value.clone());
                        }
                    }
                }
            }
            opentodo_api::patch_task(&account.server_origin, &token, &id, &written, None).await?;
            id
        }
    };
    tray_tasks::wake(&app);
    Ok(id)
}

async fn write_one(
    app: &AppHandle,
    window: &WebviewWindow,
    habit_id: &str,
    fields: Value,
) -> Result<(), String> {
    desktop::require_task_window(window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    habit_board::require_listed(&account.key(), habit_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::patch_task(&account.server_origin, &token, habit_id, &fields, None).await?;
    tray_tasks::wake(app);
    Ok(())
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as i64)
}

/// Takes a habit out of every list, keeping its history, or resumes it.
#[tauri::command]
pub async fn graduate_habit(
    app: AppHandle,
    window: WebviewWindow,
    habit_id: String,
    graduated: bool,
) -> Result<(), String> {
    let at = graduated.then(now_millis);
    write_one(
        &app,
        &window,
        &habit_id,
        json!({ "habit_graduated_at": at }),
    )
    .await
}

/// The task stays and repeats; it is no longer tracked as a habit.
#[tauri::command]
pub async fn stop_habit(
    app: AppHandle,
    window: WebviewWindow,
    habit_id: String,
) -> Result<(), String> {
    write_one(&app, &window, &habit_id, json!({ "habit": false })).await
}

/// Moves the habit to the OpenTodo Trash.
#[tauri::command]
pub async fn delete_habit(
    app: AppHandle,
    window: WebviewWindow,
    habit_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    habit_board::require_listed(&account.key(), &habit_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::delete_task(&account.server_origin, &token, &habit_id).await?;
    tray_tasks::wake(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft() -> Draft {
        Draft {
            title: " Read ".into(),
            rule: Some("every day".into()),
            day_part: "evening".into(),
            tiny: "One page".into(),
            anchor: "After dinner".into(),
            color: "#22c55e".into(),
            target: 0,
            period: String::new(),
            amount: 0.0,
            step: 0.0,
            unit: String::new(),
        }
    }

    #[test]
    fn writes_the_habit_fields_the_api_takes() {
        let written = fields(&draft()).unwrap();
        assert_eq!(written["title"], "Read");
        assert_eq!(written["habit"], true);
        // Evening is the flag, not a part of the day.
        assert_eq!(written["evening"], true);
        assert_eq!(written["day_part"], Value::Null);
        assert_eq!(written["habit_tiny"], "One page");
        let morning = Draft {
            day_part: "morning".into(),
            ..draft()
        };
        let written = fields(&morning).unwrap();
        assert_eq!(
            (written["day_part"].as_str(), &written["evening"]),
            (Some("morning"), &json!(false))
        );
    }

    #[test]
    fn refuses_what_the_api_would() {
        let bad = |change: fn(&mut Draft)| {
            let mut draft = draft();
            change(&mut draft);
            fields(&draft).is_err()
        };
        assert!(bad(|d| d.title = "  ".into()));
        assert!(bad(|d| d.color = "green".into()));
        assert!(bad(|d| d.day_part = "night".into()));
        assert!(bad(|d| d.target = 32));
        // A target needs a period and a period needs a target.
        assert!(bad(|d| d.target = 3));
        assert!(bad(|d| d.period = "week".into()));
        assert!(bad(|d| d.amount = 8.0));
        assert!(bad(|d| d.amount = f64::NAN));
        let mut counted = draft();
        counted.target = 3;
        counted.period = "week".into();
        counted.amount = 8.0;
        counted.step = 1.0;
        assert!(fields(&counted).is_ok());
    }

    #[test]
    fn takes_the_rule_only_from_opentodo() {
        let parsed = json!({ "fields": { "recurrence": " every weekday ", "due": { "date": "2026-12-14" } } });
        let read = rule_fields(&parsed).unwrap();
        assert_eq!(read["recurrence"], "every weekday");
        assert_eq!(read["due"]["date"], "2026-12-14");
        assert!(rule_fields(&json!({ "fields": {} })).is_err());
        assert!(rule_fields(&json!({ "fields": { "recurrence": "" } })).is_err());
    }

    #[test]
    fn reads_the_settings_of_a_habit() {
        let read = settings(&json!({
            "title": "Read", "recurrence": "every day", "evening": true, "habit_tiny": "One page",
            "habit_color": "#22c55e", "habit_target": 3, "habit_period": "week",
            "habit_amount": 8, "habit_step": 1, "habit_unit": "pages"
        }));
        assert_eq!(read.day_part, "evening");
        assert_eq!(
            (read.target, read.period.as_str(), read.amount),
            (3, "week", 8.0)
        );
        let plain = settings(&json!({ "title": "x", "day_part": "afternoon" }));
        assert_eq!((plain.day_part.as_str(), plain.rule), ("afternoon", None));
    }
}
