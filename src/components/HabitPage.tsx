import { useEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatDay } from "./TaskProperties";
import { addDays } from "./calendarModel";
import { readFirstDay } from "./calendarSettings";
import { HABIT_COLORS, PARTS, daysText, habitColor, keptWithin, monthCells, notedDays, parseAmount, stateName, weekdayRates, yearColumns, type Habit, type HabitDay, type HabitPageData, type HabitSettings } from "./habitsModel";

export type Entry = { kind: "done" | "tiny" | "skipped" | "clear" } | { kind: "add" | "set"; value: number };
export type Log = (habit: Habit, day: string, entry: Entry, said: string, note?: string) => Promise<void>;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REPEATS = ["every day", "every weekday", "every week", "every 2 weeks", "every month"];

/** The numbers and history of one habit, all of it as the server counts it. */
export function HabitPage({ id, today, busy, log, onEdit, onBack, onChanged, onMessage }: {
  id: string;
  today: string;
  busy: boolean;
  log: Log;
  onEdit: (settings: HabitSettings) => void;
  onBack: () => void;
  onChanged: () => void;
  onMessage: (text: string, failed?: boolean) => void;
}) {
  const [page, setPage] = useState<HabitPageData | null>(null);
  const [error, setError] = useState("");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [confirming, setConfirming] = useState<"delete" | "stop" | null>(null);
  const sequence = useRef(0);
  const firstDay = readFirstDay();

  const read = async () => {
    const mine = ++sequence.current;
    try {
      const next = await invoke<HabitPageData>("habit_page", { habitId: id, today });
      if (mine === sequence.current) { setPage(next); setError(""); }
    } catch (reason) {
      if (mine === sequence.current) setError(String(reason));
    }
  };
  useEffect(() => { void read(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (command: "graduate_habit" | "stop_habit" | "delete_habit", said: string, extra: object = {}) => {
    try {
      await invoke(command, { habitId: id, ...extra });
      onMessage(said);
      onChanged();
      if (command === "graduate_habit") await read();
      else onBack();
    } catch (reason) {
      onMessage(String(reason), true);
    }
    setConfirming(null);
  };

  if (!page) return error ? <p className="planner-error" role="alert">{error} <button type="button" onClick={() => void read()}>Try again</button> <button type="button" onClick={onBack}>Back</button></p> : <p className="planner-loading">Loading the habit…</p>;
  const { habit, days, settings } = page;
  const graduated = habit.graduatedAt !== null;
  const color = habitColor({ id: habit.id, color: settings.color });
  const week = keptWithin(days, today, 7);
  const thirty = keptWithin(days, today, 30);
  const rates = weekdayRates(days, today);
  const logHere: Log = async (target, day, entry, said, note) => { await log(target, day, entry, said, note); await read(); };
  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const { blank, cells } = monthCells(month, days, firstDay);
  const stateOf = new Map(days.map((day) => [day.date, day] as const));
  const noted = notedDays(days);

  return (
    <div className="habit-page" style={{ "--habit": color } as React.CSSProperties}>
      <div className="habit-page-bar">
        <button type="button" onClick={onBack}>← Habits</button>
        <span className="habit-page-actions">
          <button type="button" onClick={() => onEdit(settings)}>Edit</button>
          <button type="button" disabled={busy} onClick={() => void act("graduate_habit", graduated ? "Resumed from today." : "Graduated. Its history stays.", { graduated: !graduated })}>{graduated ? "Resume" : "Graduate"}</button>
        </span>
      </div>
      <h2>{habit.title}</h2>
      <p className="habit-sub">{[habit.rule, habit.anchor, graduated ? "Graduated" : habit.atRisk ? "At risk today" : habit.backOnTrack ? "Back on track" : ""].filter(Boolean).join(" · ")}</p>

      <div className="habit-tiles">
        <div><b>{daysText(habit.streak)}</b><span>Streak</span></div>
        <div><b>{daysText(habit.bestStreak)}</b><span>Best streak</span></div>
        <div><b>{habit.strength}%</b><span>Strength</span></div>
        <div><b>{week.kept}/{week.of}</b><span>Last 7 days</span></div>
        <div><b>{thirty.kept}/{thirty.of}</b><span>Last 30 days</span></div>
      </div>

      <section aria-label="Month">
        <div className="habit-month-bar">
          <button type="button" aria-label="Previous month" onClick={() => setMonth(addDays(`${month}-01`, -1).slice(0, 7))}>‹</button>
          <strong>{monthName}</strong>
          <button type="button" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(addDays(`${month}-28`, 5).slice(0, 7))}>›</button>
        </div>
        <div className="habit-month" role="grid">
          {Array.from({ length: 7 }, (_, index) => <span key={index} className="habit-head">{WEEKDAYS[(firstDay + index) % 7]}</span>)}
          {Array.from({ length: blank }, (_, index) => <span key={`b${index}`} />)}
          {cells.map((cell) => (
            <span key={cell.date} className="habit-cell" data-state={cell.state ?? "none"} data-today={cell.date === today || undefined} title={`${formatDay(cell.date)}: ${cell.state ? stateName(cell.state) : "Not scheduled"}`}>{Number(cell.date.slice(8))}</span>
          ))}
        </div>
      </section>

      <section aria-label="By weekday">
        <h3>By weekday</h3>
        <div className="habit-weekdays">
          {Array.from({ length: 7 }, (_, index) => {
            const weekday = (firstDay + index) % 7;
            const rate = rates[weekday];
            return <div key={weekday}><i style={{ height: `${Math.round((rate ?? 0) * 100)}%` }} /><span>{WEEKDAYS[weekday]}</span><small>{rate === null ? "–" : `${Math.round(rate * 100)}%`}</small></div>;
          })}
        </div>
      </section>

      <section aria-label="Year">
        <h3>Past year</h3>
        <div className="habit-year" aria-hidden="true">
          {yearColumns(days, today, firstDay).map((column, index) => (
            <div key={index}>{column.map((cell) => <i key={cell.date} data-state={cell.state ?? "none"} title={`${formatDay(cell.date)}: ${cell.state ? stateName(cell.state) : "–"}`} />)}</div>
          ))}
        </div>
      </section>

      {noted.length > 0 && (
        <section aria-label="Notes">
          <h3>Notes</h3>
          <ul className="habit-notes">{noted.slice(0, 20).map((day) => <li key={day.date}><small>{formatDay(day.date)}</small> {day.note}</li>)}</ul>
        </section>
      )}

      <section aria-label="Check-ins">
        <h3>Check-ins</h3>
        <Checkins habit={habit} days={days.filter((day) => day.date <= today && day.state !== "upcoming").slice(0, 31)} today={today} busy={busy} log={logHere} />
      </section>

      <section className="habit-danger" aria-label="Remove">
        {confirming ? (
          <p role="alert">
            {confirming === "delete" ? "Move this habit to the OpenTodo Trash?" : "Keep the task and stop tracking it as a habit? Its check-ins stay in OpenTodo."}{" "}
            <button type="button" onClick={() => void act(confirming === "delete" ? "delete_habit" : "stop_habit", confirming === "delete" ? "Moved to the Trash." : "No longer a habit.")}>{confirming === "delete" ? "Delete" : "Stop tracking"}</button>{" "}
            <button type="button" onClick={() => setConfirming(null)}>Cancel</button>
          </p>
        ) : (
          <>
            <button type="button" onClick={() => setConfirming("stop")}>Stop tracking as a habit</button>
            <button type="button" onClick={() => setConfirming("delete")}>Delete habit</button>
          </>
        )}
      </section>
    </div>
  );
}

/** Marks, or corrects, the last days of a habit. */
function Checkins({ habit, days, today, busy, log }: { habit: Habit; days: HabitDay[]; today: string; busy: boolean; log: Log }) {
  const [problem, setProblem] = useState("");
  const dayText = (day: string) => (day === today ? "Today" : formatDay(day));
  const set = (event: FormEvent, day: string) => {
    event.preventDefault();
    const value = parseAmount(new FormData(event.currentTarget as HTMLFormElement).get("total") as string);
    if (value === null) return setProblem("Enter an amount, such as 2 or 0.5.");
    setProblem("");
    void log(habit, day, { kind: "set", value }, `${dayText(day)} set to ${value}.`);
  };
  const note = (event: FormEvent, day: HabitDay) => {
    event.preventDefault();
    const text = (new FormData(event.currentTarget as HTMLFormElement).get("note") as string).trim();
    if (text) void log(habit, day.date, { kind: day.state === "tiny" ? "tiny" : "done" }, `Noted ${dayText(day.date)}.`, text);
  };
  return (
    <>
      {problem && <p className="list-error" role="alert">{problem}</p>}
      <ul className="habit-days">
        {days.map((day) => (
          <li key={day.date}>
            <span>{dayText(day.date)}</span>
            <small>{stateName(day.state)}</small>
            {habit.amount !== null ? (
              <form onSubmit={(event) => set(event, day.date)}>
                <input key={day.amount ?? 0} name="total" type="text" inputMode="decimal" defaultValue={day.amount ?? 0} aria-label={`Total on ${dayText(day.date)}`} />
                <button type="submit" disabled={busy}>Set</button>
              </form>
            ) : (
              <span className="habit-states">
                {([["done", "Done"], ...(habit.tiny ? [["tiny", "Tiny"]] : []), ["skipped", "Skip"], ["clear", "Clear"]] as const).map(([kind, name]) => (
                  <button type="button" key={kind} disabled={busy} aria-pressed={day.state === kind || (kind === "skipped" && day.state === "skipped")} onClick={() => void log(habit, day.date, { kind } as Entry, `${dayText(day.date)}: ${kind === "clear" ? "cleared" : stateName(kind).toLowerCase()}.`)}>{name}</button>
                ))}
              </span>
            )}
            {(day.state === "done" || day.state === "tiny") && habit.amount === null && (
              <form className="habit-note" onSubmit={(event) => note(event, day)}>
                <input key={day.note ?? ""} name="note" type="text" maxLength={500} defaultValue={day.note ?? ""} placeholder="Add a note" aria-label={`Note for ${dayText(day.date)}`} />
                <button type="submit" disabled={busy}>Save</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

const blank: HabitSettings = { title: "", rule: null, dayPart: "", tiny: "", anchor: "", color: "", target: 0, period: "", amount: 0, step: 0, unit: "" };

/** Making a habit, or changing one. */
export function HabitForm({ id, initial, onSaved, onCancel, onMessage }: {
  id: string | null;
  initial: HabitSettings | null;
  onSaved: (id: string) => void;
  onCancel: () => void;
  onMessage: (text: string, failed?: boolean) => void;
}) {
  const start = initial ?? blank;
  const [title, setTitle] = useState(start.title);
  const [rule, setRule] = useState(start.rule ?? (id ? "" : "every day"));
  const [mode, setMode] = useState<"days" | "target" | "amount">(start.target > 0 ? "target" : start.amount > 0 ? "amount" : "days");
  const [target, setTarget] = useState(String(start.target || 3));
  const [period, setPeriod] = useState<"week" | "month">(start.period === "month" ? "month" : "week");
  const [amount, setAmount] = useState(start.amount ? String(start.amount) : "");
  const [step, setStep] = useState(start.step ? String(start.step) : "1");
  const [unit, setUnit] = useState(start.unit);
  const [part, setPart] = useState(start.dayPart);
  const [tiny, setTiny] = useState(start.tiny);
  const [anchor, setAnchor] = useState(start.anchor);
  const [color, setColor] = useState(start.color);
  const [problem, setProblem] = useState("");
  const [reading, setReading] = useState("");
  const [saving, setSaving] = useState(false);
  const key = useRef(crypto.randomUUID());
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const check = async () => {
    if (mode === "target" || !rule.trim()) return setReading("");
    try { setReading(`Repeats ${await invoke<string>("habit_rule", { words: rule })}`); } catch (reason) { setReading(String(reason)); }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const wanted = mode === "amount" ? parseAmount(amount) : 0;
    const each = mode === "amount" ? parseAmount(step) : 0;
    const times = mode === "target" ? Number(target) : 0;
    if (!title.trim()) return setProblem("Give the habit a title.");
    if (mode === "amount" && (!wanted || !each)) return setProblem("Enter a daily amount and a step, such as 8 and 1.");
    if (mode === "target" && !(Number.isInteger(times) && times >= 1 && times <= 31)) return setProblem("A target is 1 to 31 check-ins.");
    setSaving(true);
    try {
      const saved = await invoke<string>("save_habit", {
        habitId: id,
        idempotencyKey: key.current,
        draft: { title, rule: mode === "target" ? null : rule, dayPart: part, tiny, anchor, color, target: times, period: mode === "target" ? period : "", amount: wanted ?? 0, step: each ?? 0, unit: mode === "amount" ? unit : "" },
      });
      onMessage(id ? "Habit saved." : "Habit made.");
      onSaved(saved);
    } catch (reason) {
      setProblem(String(reason));
      setSaving(false);
    }
  };

  return (
    <form className="habit-form" onSubmit={(event) => void submit(event)} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }}>
      <h2>{id ? "Edit habit" : "New habit"}</h2>
      <label>Title<input ref={first} value={title} maxLength={500} onChange={(event) => setTitle(event.target.value)} /></label>
      <fieldset>
        <legend>How you count it</legend>
        {([["days", "On days"], ["target", "Times a week or month"], ["amount", "An amount a day"]] as const).map(([value, name]) => (
          <label key={value} className="habit-radio"><input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} />{name}</label>
        ))}
      </fieldset>
      {mode === "target" ? (
        <div className="habit-row-fields">
          <label>Check-ins<input inputMode="numeric" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
          <label>Each<select value={period} onChange={(event) => setPeriod(event.target.value as "week" | "month")}><option value="week">week</option><option value="month">month</option></select></label>
        </div>
      ) : (
        <>
          <label>Repeats<input value={rule} maxLength={200} onChange={(event) => setRule(event.target.value)} onBlur={() => void check()} placeholder="every weekday" /></label>
          <div className="habit-chips">{REPEATS.map((words) => <button type="button" key={words} aria-pressed={rule === words} onClick={() => { setRule(words); setReading(""); }}>{words}</button>)}</div>
          {reading && <p className="habit-read" role="status">{reading}</p>}
        </>
      )}
      {mode === "amount" && (
        <div className="habit-row-fields">
          <label>Daily goal<input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
          <label>Step<input inputMode="decimal" value={step} onChange={(event) => setStep(event.target.value)} /></label>
          <label>Unit<input value={unit} maxLength={40} onChange={(event) => setUnit(event.target.value)} placeholder="glasses" /></label>
        </div>
      )}
      <label>Part of the day
        <select value={part} onChange={(event) => setPart(event.target.value as typeof part)}>
          {PARTS.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      </label>
      <label>Tiny version<input value={tiny} maxLength={200} onChange={(event) => setTiny(event.target.value)} placeholder="Two minutes is enough" /></label>
      <label>After<input value={anchor} maxLength={200} onChange={(event) => setAnchor(event.target.value)} placeholder="After my morning coffee" /></label>
      <fieldset>
        <legend>Colour</legend>
        <div className="habit-swatches">
          <button type="button" aria-pressed={color === ""} onClick={() => setColor("")}>Auto</button>
          {HABIT_COLORS.map((swatch) => <button type="button" key={swatch} aria-label={swatch} aria-pressed={color === swatch} style={{ background: swatch }} onClick={() => setColor(swatch)} />)}
        </div>
      </fieldset>
      {problem && <p className="list-error" role="alert">{problem}</p>}
      <div className="list-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={saving}>{id ? "Save" : "Make habit"}</button>
      </div>
    </form>
  );
}
