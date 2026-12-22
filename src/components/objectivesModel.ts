/** Objectives: a few short lines for a quarter or an ISO week, as OpenTodo keeps them. */
import { addDays, daysText, isoWeek, rangeFor } from "./calendarModel.ts";

export type Objective = {
  id: string;
  title: string;
  /** A quarter "2026-Q4" or an ISO week "2026-W52". */
  period: string;
  position: number;
  /** Unix milliseconds; 0 while it is open. */
  doneAt: number;
  createdAt: number;
};

export type ObjectiveBoard = { supported: boolean; items: Objective[] };

export type ObjectiveChange =
  | { action: "add"; title: string; period: string }
  | { action: "rename"; id: string; title: string }
  | { action: "finish"; id: string; doneAt: number }
  | { action: "place"; id: string; position: number }
  | { action: "carry"; id: string; period: string; position: number }
  | { action: "drop"; id: string }
  | { action: "restore"; id: string };

/** The most open objectives the server takes in one period. */
export const MAX_OPEN = 5;
export const MAX_TITLE = 140;
/** The title counts down from this many characters left. */
export const COUNTDOWN = 20;
const STEP = 1024;

const weekName = (day: string): string => {
  const { year, week } = isoWeek(day);
  return `${year}-W${String(week).padStart(2, "0")}`;
};

export type Periods = { quarter: string; week: string; nextWeek: string; lastQuarter: string; lastWeek: string };

/** The Monday inside the user's own week, which names it, as in OpenTodo. */
function mondayOf(today: string, firstDay: number): string {
  return addDays(rangeFor("week", today, firstDay).from, (1 - firstDay + 7) % 7);
}

export function periodsOf(today: string, firstDay: number): Periods {
  const monday = mondayOf(today, firstDay);
  const year = Number(today.slice(0, 4));
  const quarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  return {
    quarter: `${year}-Q${quarter}`,
    week: weekName(monday),
    nextWeek: weekName(addDays(monday, 7)),
    lastQuarter: quarter > 1 ? `${year}-Q${quarter - 1}` : `${year - 1}-Q4`,
    lastWeek: weekName(addDays(monday, -7)),
  };
}

/** "Q4 2026", or the days of a week: "Dec 21 – 27". */
export function periodText(period: string): string {
  const year = period.slice(0, 4);
  if (period[5] === "Q") return `${period.slice(5)} ${year}`;
  // 4 January is always in the first ISO week.
  const first = rangeFor("week", `${year}-01-04`, 1).from;
  const monday = addDays(first, (Number(period.slice(6)) - 1) * 7);
  return daysText({ first: monday, last: addDays(monday, 6) });
}

export type ObjectiveGroup = {
  period: string;
  name: string;
  /** "Q4", "This week": for the closed strip. */
  short: string;
  dates: string;
  /** Where an open one can be carried to. */
  carry?: { period: string; name: string };
  /** Open ones of the period before, offered here. */
  before?: { period: string; name: string };
};

/** The quarter, this week, and next week, with what the ones before left open. */
export function pageGroups(today: string, firstDay: number): ObjectiveGroup[] {
  const at = periodsOf(today, firstDay);
  return [
    { ...quarterGroup(at.quarter), before: { period: at.lastQuarter, name: `Still open from ${periodText(at.lastQuarter)}` } },
    { ...weekGroup(at.week, "This week"), carry: { period: at.nextWeek, name: "To next week" }, before: { period: at.lastWeek, name: "Still open from last week" } },
    weekGroup(at.nextWeek, "Next week"),
  ];
}

/** Above the Plan: next week only when the Plan begins in it. */
export function stripGroups(today: string, planStart: string, firstDay: number): ObjectiveGroup[] {
  const at = periodsOf(today, firstDay);
  const groups = [quarterGroup(at.quarter), weekGroup(at.week, "This week")];
  if (periodsOf(planStart, firstDay).week === at.nextWeek) groups.push(weekGroup(at.nextWeek, "Next week"));
  return groups;
}

const quarterGroup = (period: string): ObjectiveGroup => ({ period, name: "This quarter", short: period.slice(5), dates: periodText(period) });
const weekGroup = (period: string, name: string): ObjectiveGroup => ({ period, name, short: name, dates: periodText(period) });

export function inPeriod(items: readonly Objective[], period: string): Objective[] {
  return items
    .filter((item) => item.period === period)
    .sort((a, b) => a.position - b.position || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export const openIn = (items: readonly Objective[], period: string): number => items.filter((item) => item.period === period && item.doneAt === 0).length;

export const canAdd = (items: readonly Objective[], period: string): boolean => openIn(items, period) < MAX_OPEN;

/** One line, as it is written. */
export const cleanTitle = (title: string): string => Array.from(title.replace(/\s+/g, " ").trim()).slice(0, MAX_TITLE).join("");

export const endOf = (items: readonly Objective[], period: string): number => Math.max(0, ...inPeriod(items, period).map((item) => item.position)) + STEP;

/** The position that puts an objective at an index of its period, or null when it is already there. */
function positionAt(items: readonly Objective[], id: string, index: (now: number) => number): number | null {
  const moved = items.find((item) => item.id === id);
  if (!moved) return null;
  const all = inPeriod(items, moved.period);
  const now = all.indexOf(moved);
  const to = index(now);
  if (to === now || to < 0 || to >= all.length) return null;
  const rest = all.filter((item) => item !== moved);
  const before = rest[to - 1]?.position;
  const after = rest[to]?.position;
  if (before === undefined) return after! - STEP;
  return after === undefined ? before + STEP : (before + after) / 2;
}

/** The place one step up or down among its neighbours, or null at the end. */
export const steppedPosition = (items: readonly Objective[], id: string, by: -1 | 1): number | null => positionAt(items, id, (now) => now + by);

/** The place just before or after another objective of the same period, or null when nothing moves. */
export function nearPosition(items: readonly Objective[], id: string, target: string, after: boolean): number | null {
  const beside = items.find((item) => item.id === target);
  if (!beside || id === target || items.find((item) => item.id === id)?.period !== beside.period) return null;
  const at = inPeriod(items, beside.period).findIndex((item) => item.id === target) + (after ? 1 : 0);
  // Leaving its own place moves everything after it one up.
  return positionAt(items, id, (now) => (now < at ? at - 1 : at));
}

/** The list as it will read once the change is written. Adding needs the server's id. */
export function applied(items: readonly Objective[], change: ObjectiveChange): Objective[] {
  if (change.action === "add" || change.action === "restore") return [...items];
  if (change.action === "drop") return items.filter((item) => item.id !== change.id);
  return items.map((item) => {
    if (item.id !== change.id) return item;
    if (change.action === "rename") return { ...item, title: change.title };
    if (change.action === "finish") return { ...item, doneAt: change.doneAt };
    if (change.action === "place") return { ...item, position: change.position };
    return { ...item, period: change.period, position: change.position };
  });
}

/** The change that takes another one back. */
export function reversed(change: ObjectiveChange, before: Objective | undefined, id: string): ObjectiveChange | null {
  if (change.action === "add") return { action: "drop", id };
  if (change.action === "drop") return { action: "restore", id };
  if (change.action === "restore") return { action: "drop", id };
  if (!before) return null;
  if (change.action === "rename") return { action: "rename", id, title: before.title };
  if (change.action === "finish") return { action: "finish", id, doneAt: before.doneAt };
  if (change.action === "place") return { action: "place", id, position: before.position };
  return { action: "carry", id, period: before.period, position: before.position };
}
