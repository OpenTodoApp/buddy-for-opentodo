import { addDays, isoWeek, rangeFor } from "./calendarModel.ts";

export type NoteRow = {
  id: string;
  title: string;
  excerpt: string;
  projectId: string | null;
  workspaceId: string | null;
  labels: string[];
  createdAt: number;
  /** Set for a daily note. */
  day: string | null;
  /** Cleared away in OpenTodo: out of the lists, still found by search. */
  shelved: boolean;
};

/** The first words of a note, without its Markdown. */
export function plainPreview(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s*(?:\\?\[![A-Za-z]+\])?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|```.*|---+\s*$)/, ""))
    .join(" ")
    .replace(/\[\^[^\]\s[]+\]:?/g, "")
    .replace(/\\(?=[[\]*_`~|])/g, "")
    .replace(/[*`~]|==/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const day = (time: Date) => Date.UTC(time.getFullYear(), time.getMonth(), time.getDate()) / 86_400_000;

/** Today, the previous seven days, then by month; by the day a note was created. */
export function noteGroups(notes: readonly NoteRow[], now: Date): { name: string; notes: NoteRow[] }[] {
  const groups: { name: string; notes: NoteRow[] }[] = [];
  for (const note of notes) {
    const made = new Date(note.createdAt);
    const age = day(now) - day(made);
    const name = !note.createdAt ? "Undated"
      : age <= 0 ? "Today"
      : age <= 7 ? "Previous 7 days"
      : made.toLocaleDateString("en", { month: "long", year: made.getFullYear() === now.getFullYear() ? undefined : "numeric" });
    const last = groups[groups.length - 1];
    if (last?.name === name) last.notes.push(note);
    else groups.push({ name, notes: [note] });
  }
  return groups;
}

/** Notes of the workspace shown; `projects` are its own. */
export function notesShown(notes: readonly NoteRow[], projects: ReadonlySet<string>, workspace: string | null, inDefault: boolean): NoteRow[] {
  if (workspace === null) return [...notes];
  return notes.filter((note) => (note.projectId ? projects.has(note.projectId) : note.workspaceId ? note.workspaceId === workspace : inDefault));
}

/** The notes filed in one project, newest first. Shelved notes are in no list but their own. */
export function projectNotes(notes: readonly NoteRow[], projectId: string): NoteRow[] {
  return notes.filter((note) => note.projectId === projectId && !note.shelved).sort((a, b) => b.createdAt - a.createdAt);
}

/** `all`, `p:` and a project, `l:` and a label, or `shelved`. Shelved notes are in no list but their own. */
export function filterNotes(notes: readonly NoteRow[], filter: string): NoteRow[] {
  if (filter === "shelved") return notes.filter((note) => note.shelved);
  const live = notes.filter((note) => !note.shelved);
  const id = filter.slice(2);
  if (filter.startsWith("p:")) return live.filter((note) => note.projectId === id);
  if (filter.startsWith("l:")) return live.filter((note) => note.labels.includes(id));
  return live;
}

/** The choices of the filter: the projects and labels that have notes, and the one chosen. */
export function noteFilters(notes: readonly NoteRow[], projects: readonly { id: string; name: string }[], labels: readonly { id: string; name: string }[], chosen: string): [string, string][] {
  const used = (filter: string) => filter === chosen || filterNotes(notes, filter).length > 0;
  return [
    ["all", "All notes"],
    ...projects.filter((project) => used(`p:${project.id}`)).map((project): [string, string] => [`p:${project.id}`, `# ${project.name}`]),
    ...labels.filter((label) => used(`l:${label.id}`)).map((label): [string, string] => [`l:${label.id}`, `@ ${label.name}`]),
    ...(used("shelved") ? [["shelved", "Shelved"] as [string, string]] : []),
  ];
}

/** The stored pictures a text shows, at most 20. */
export function pictureIds(markdown: string): string[] {
  const ids = [...markdown.matchAll(/!\[[^\]]*\]\(attachment:([A-Za-z0-9_-]+)\)/g)].map((found) => found[1]!);
  return [...new Set(ids)].slice(0, 20);
}

/** The weeks of a month for the small calendar, each with its ISO number. */
export function monthWeeks(day: string, firstDay: 0 | 1): { week: number; days: string[] }[] {
  const { days } = rangeFor("month", day, firstDay);
  return Array.from({ length: days.length / 7 }, (_, index) => {
    const row = days.slice(index * 7, index * 7 + 7);
    // The Thursday of a row names its week, whichever day it starts on.
    return { week: isoWeek(addDays(row[0]!, firstDay === 0 ? 4 : 3)).week, days: row };
  });
}

/** A link to something in OpenTodo, written as `?note=`, `?task=`, or `?project=`. */
export function internalLink(link: string): { kind: "note" | "task" | "project"; id: string } | null {
  const found = /^\?(note|task|project)=([A-Za-z0-9_-]+)$/.exec(link);
  return found && { kind: found[1] as "note" | "task" | "project", id: found[2]! };
}

export const DRAWING_SUFFIX = ".excalidraw.png";

export function drawingName(now: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `Drawing ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}${DRAWING_SUFFIX}`;
}

/**
 * The text with a stored drawing in it: a new one goes on its own line at the
 * end, a changed one takes the old one's place. Unchanged when the old drawing
 * was only attached, never written in the text.
 */
export function withDrawing(text: string, name: string, id: string, replaced: string | null): string {
  if (replaced) return text.split(`](attachment:${replaced})`).join(`](attachment:${id})`);
  const line = `![${name}](attachment:${id})`;
  return text.trim() ? `${text.replace(/\s+$/, "")}\n\n${line}` : line;
}

/** The title Buddy gives the note of a day, which the daily note shortcut fills. */
export const DAILY_PREFIX = "Daily · ";

/**
 * The day a note belongs to in the Journal: the web's daily note carries its day,
 * and Buddy's own note of the day is named after it.
 */
export function dayOf(note: Pick<NoteRow, "day" | "title">): string | null {
  if (note.day) return note.day;
  const found = /^Daily · (\d{4}-\d{2}-\d{2})$/.exec(note.title);
  return found ? found[1]! : null;
}

export type JournalItem =
  | { kind: "day"; day: string; notes: NoteRow[] }
  | { kind: "quiet"; from: string; to: string; count: number };

/**
 * The Journal from the newest day down: every day with a note, today even without
 * one, and the days between them folded into one quiet line. A day with two notes
 * (the web's and Buddy's) lists the web's first.
 */
export function journalFlow(rows: readonly NoteRow[], today: string): JournalItem[] {
  const byDay = new Map<string, NoteRow[]>();
  for (const row of rows) {
    const day = dayOf(row);
    if (day) byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  if (!byDay.has(today)) byDay.set(today, []);
  const days = [...byDay.keys()].sort().reverse();
  const flow: JournalItem[] = [];
  days.forEach((day, at) => {
    const before = days[at - 1];
    if (before) {
      const first = addDays(day, 1);
      const last = addDays(before, -1);
      if (first <= last) flow.push({ kind: "quiet", from: first, to: last, count: daysBetween(first, last) + 1 });
    }
    const notes = byDay.get(day)!;
    flow.push({ kind: "day", day, notes: [...notes.filter((note) => note.day), ...notes.filter((note) => !note.day)] });
  });
  return flow;
}

function daysBetween(from: string, to: string): number {
  const at = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8))) / 86_400_000;
  return at(to) - at(from);
}

/** The element a day is shown in: its own section, or the quiet line it falls in. */
export function journalAnchor(flow: readonly JournalItem[], day: string): string | null {
  for (const item of flow) {
    if (item.kind === "day" && item.day === day) return `journal-${day}`;
    if (item.kind === "quiet" && item.from <= day && day <= item.to) return `journal-quiet-${item.from}`;
  }
  return null;
}

/** The nearest day with a note before or after `from`; `older` looks down the page. */
export function nextWritten(flow: readonly JournalItem[], from: string, older: boolean): string | null {
  const written = flow.flatMap((item) => (item.kind === "day" && (item.notes.length > 0 || item.day === from) ? [item.day] : []));
  return (older ? written.find((day) => day < from) : [...written].reverse().find((day) => day > from)) ?? null;
}
