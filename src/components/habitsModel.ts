import { addDays, monthDays } from "./calendarModel.ts";

export type HabitDay = { date: string; state: string; amount: number | null; note: string | null };

export type DayPart = "" | "morning" | "afternoon" | "evening";

export type Habit = {
  id: string;
  title: string;
  unit: string;
  projectId: string | null;
  amount: number | null;
  step: number | null;
  todayAmount: number | null;
  current: string | null;
  pending: boolean;
  target: number | null;
  period: string | null;
  kept: number;
  keptOf: number;
  /** 0 to 100. */
  strength: number;
  streak: number;
  bestStreak: number;
  atRisk: boolean;
  backOnTrack: boolean;
  dayPart: DayPart;
  rule: string | null;
  tiny: string | null;
  anchor: string | null;
  graduatedAt: number | null;
  /** Its own colour, or empty for the automatic one. */
  color: string;
  days: HabitDay[];
};

export type HabitBoard = { today: string; habits: Habit[]; graduated: Habit[]; more: number };

export type HabitSettings = {
  title: string;
  rule: string | null;
  dayPart: DayPart;
  tiny: string;
  anchor: string;
  color: string;
  target: number;
  period: "" | "week" | "month";
  amount: number;
  step: number;
  unit: string;
};

export type HabitPageData = { habit: Habit; days: HabitDay[]; settings: HabitSettings };

const STATES: Record<string, string> = {
  done: "Done",
  tiny: "Tiny version",
  partial: "Partly done",
  skipped: "Skipped",
  missed: "Missed",
  rest: "No check-in",
  pending: "To do",
  upcoming: "Later",
};

export const stateName = (state: string): string => STATES[state] ?? state;

const round = (value: number) => String(Math.round(value * 100) / 100);

export const amountText = (habit: Habit, value: number): string => `${round(value)} of ${round(habit.amount ?? 0)} ${habit.unit}`.trim();

export type HabitStatus = { text: string; tone: "done" | "due" | "late" | "quiet" };

/** Where a habit stands today, from what the server says. */
export function habitStatus(habit: Habit, today: string, dayText: (day: string) => string): HabitStatus {
  const state = habit.days.find((day) => day.date === today)?.state;
  const period = habit.target ? ` · ${habit.kept} of ${habit.target} this ${habit.period ?? "period"}` : "";
  const late = habit.pending && habit.current !== null && habit.current < today;
  const due = habit.pending && habit.current !== null && habit.current <= today;
  if (habit.amount !== null) {
    const done = (habit.todayAmount ?? 0) >= habit.amount;
    return { text: amountText(habit, habit.todayAmount ?? 0) + period, tone: done ? "done" : late ? "late" : due ? "due" : "quiet" };
  }
  if (state === "done" || state === "tiny") return { text: stateName(state) + period, tone: "done" };
  if (state === "skipped") return { text: "Skipped today" + period, tone: "quiet" };
  if (late) return { text: `Due since ${dayText(habit.current!)}` + period, tone: "late" };
  if (due) return { text: "To do" + period, tone: "due" };
  return { text: (habit.current ? `Next: ${dayText(habit.current)}` : "Nothing due") + period, tone: "quiet" };
}

/** A typed amount, with a point or a comma; none when it is not one. */
export function parseAmount(text: string): number | null {
  const value = text.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
}

/** Habits of the workspace shown; `projects` are its own, and one without a project belongs to the default one. */
export function habitsShown(habits: readonly Habit[], projects: ReadonlySet<string>, narrowed: boolean, inDefault: boolean): Habit[] {
  return narrowed ? habits.filter((habit) => (habit.projectId ? projects.has(habit.projectId) : inDefault)) : [...habits];
}

/** The parts of the day, in the order the board draws them. */
export const PARTS: { id: DayPart; name: string }[] = [
  { id: "morning", name: "Morning" },
  { id: "afternoon", name: "Afternoon" },
  { id: "evening", name: "Evening" },
  { id: "", name: "Anytime" },
];

/** The habits by part of the day, each part by title, leaving out the empty ones. */
export function groupHabits(habits: readonly Habit[]): { id: DayPart; name: string; habits: Habit[] }[] {
  return PARTS.map((part) => ({ ...part, habits: habits.filter((habit) => habit.dayPart === part.id).sort((a, b) => a.title.localeCompare(b.title)) })).filter((group) => group.habits.length > 0);
}

/** The week board's columns: the last `count` days, today at the end. */
export const boardDays = (today: string, count = 7): string[] => Array.from({ length: count }, (_, index) => addDays(today, index - count + 1));

/** A state that counts as kept: the habit was done, in full or in its tiny version, or in part. */
export const isKept = (state: string | undefined): boolean => state === "done" || state === "tiny" || state === "partial";

/** A scheduled day that is over and was not kept or skipped. */
const isMissed = (state: string | undefined): boolean => state === "missed";

export type Tiles = { done: number; due: number; kept: number; keptOf: number; streak: number; streakHabit: string };

/** The three tiles over the board: today, the last seven days, and the longest streak. */
export function boardTiles(habits: readonly Habit[], today: string): Tiles {
  let [done, due, kept, keptOf, streak, streakHabit] = [0, 0, 0, 0, 0, ""];
  for (const habit of habits) {
    const state = habit.days.find((day) => day.date === today)?.state;
    if (state === "done" || state === "tiny" || state === "partial" || state === "pending") {
      due += 1;
      if (isKept(state)) done += 1;
    }
    kept += habit.kept;
    keptOf += habit.keptOf;
    if (habit.streak > streak) [streak, streakHabit] = [habit.streak, habit.title];
  }
  return { done, due, kept, keptOf, streak, streakHabit };
}

/** A habit's own colour, or one picked from its id so that it keeps the same one. */
export const HABIT_COLORS = ["#2563eb", "#0f766e", "#15803d", "#a16207", "#c2410c", "#be123c", "#7e22ce", "#475569"];

export function habitColor(habit: Pick<Habit, "id" | "color">): string {
  if (/^#[0-9a-fA-F]{6}$/.test(habit.color)) return habit.color;
  let sum = 0;
  for (const letter of habit.id) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0;
  return HABIT_COLORS[sum % HABIT_COLORS.length]!;
}

/** Kept and scheduled days in the `count` days up to `today`, from the days the server lists. */
export function keptWithin(days: readonly HabitDay[], today: string, count: number): { kept: number; of: number } {
  const first = addDays(today, 1 - count);
  let [kept, of] = [0, 0];
  for (const day of days) {
    if (day.date < first || day.date > today) continue;
    if (isKept(day.state)) kept += 1;
    if (isKept(day.state) || isMissed(day.state)) of += 1;
  }
  return { kept, of };
}

/** For each day of the week (0 is Sunday), the share of its scheduled days that were kept; null when none were. */
export function weekdayRates(days: readonly HabitDay[], today: string): (number | null)[] {
  const kept = Array<number>(7).fill(0);
  const of = Array<number>(7).fill(0);
  for (const day of days) {
    if (day.date > today) continue;
    const weekday = new Date(`${day.date}T00:00:00Z`).getUTCDay();
    if (isKept(day.state)) kept[weekday]! += 1;
    if (isKept(day.state) || isMissed(day.state)) of[weekday]! += 1;
  }
  return kept.map((count, weekday) => (of[weekday]! > 0 ? count / of[weekday]! : null));
}

export type YearCell = { date: string; state: string | null };

/** The last 53 weeks, a column each from the first day of the week: seven cells per column. */
export function yearColumns(days: readonly HabitDay[], today: string, firstDay: 0 | 1): YearCell[][] {
  const states = new Map(days.map((day) => [day.date, day.state] as const));
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const start = addDays(today, -((weekday - firstDay + 7) % 7) - 52 * 7);
  return Array.from({ length: 53 }, (_, column) => Array.from({ length: 7 }, (_, row) => {
    const date = addDays(start, column * 7 + row);
    return { date, state: date > today ? null : states.get(date) ?? null };
  }));
}

/** The cells of a month for the grid: its days, with the state of each and the blanks before the first. */
export function monthCells(month: string, days: readonly HabitDay[], firstDay: 0 | 1): { blank: number; cells: YearCell[] } {
  const states = new Map(days.map((day) => [day.date, day.state] as const));
  const { blank, days: dates } = monthDays(month, firstDay);
  return { blank, cells: dates.map((date) => ({ date, state: states.get(date) ?? null })) };
}

/** The days with a note, newest first. */
export const notedDays = (days: readonly HabitDay[]): HabitDay[] => days.filter((day) => day.note).sort((a, b) => b.date.localeCompare(a.date));

/** The streak in words, for a tile. */
export const daysText = (count: number): string => `${count} ${count === 1 ? "day" : "days"}`;
