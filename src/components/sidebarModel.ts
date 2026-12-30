import { foldName, projectPath, suggestionsForToken, type CaptureProject, type CaptureSuggestions } from "./captureSuggestions.ts";

export type ListRef = { kind: "project" | "label" | "view"; id: string };

export type ListCounts = { projects: Record<string, number>; labels: Record<string, number> };

/** A filter saved in OpenTodo, whose tasks the server chooses. */
export type SavedView = { id: string; name: string; color: string | null; groupBy: string };

/** What "g /", "g ⇧P", "g l", and "g ⇧V" look through. */
export type Finding = "find" | "projects" | "labels" | "views";

export type SidebarChoices = {
  hidden: boolean;
  projectsOpen: boolean;
  labelsOpen: boolean;
  viewsOpen: boolean;
  /** Projects whose sub-projects are folded away. */
  folded: string[];
  favouritesOpen: boolean;
  /** "project:<id>", "label:<id>", and "view:<id>" marked here because the server does not share the account's favourites. Moved there once it does. */
  favourites: string[];
};

const KEY = "buddy.sidebar";
const FIRST: SidebarChoices = { hidden: false, projectsOpen: true, labelsOpen: false, viewsOpen: true, folded: [], favouritesOpen: true, favourites: [] };

const texts = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 500) : []);

export function readSidebar(): SidebarChoices {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<SidebarChoices>;
    const flag = (value: unknown, first: boolean) => (typeof value === "boolean" ? value : first);
    return {
      hidden: flag(saved.hidden, FIRST.hidden),
      projectsOpen: flag(saved.projectsOpen, FIRST.projectsOpen),
      labelsOpen: flag(saved.labelsOpen, FIRST.labelsOpen),
      viewsOpen: flag(saved.viewsOpen, FIRST.viewsOpen),
      folded: texts(saved.folded),
      favouritesOpen: flag(saved.favouritesOpen, FIRST.favouritesOpen),
      favourites: texts(saved.favourites),
    };
  } catch {
    return FIRST;
  }
}

export function writeSidebar(choices: SidebarChoices): void {
  localStorage.setItem(KEY, JSON.stringify(choices));
}

const favourite = (list: ListRef) => `${list.kind}:${list.id}`;

/** Whether a list is among the favourites, wherever it is marked. `account` is null when OpenTodo does not share its own. */
export const isFavourite = (choices: SidebarChoices, account: readonly string[] | null, list: ListRef) =>
  (account?.includes(favourite(list)) ?? false) || choices.favourites.includes(favourite(list));

/**
 * The favourites after the star, its key, or the menu. They are the account's;
 * marks are kept on this computer only while the server does not share its own.
 */
export function pressFavourite(choices: SidebarChoices, account: readonly string[] | null, list: ListRef): { on: boolean; choices: SidebarChoices; account: string[] | null } {
  const entry = favourite(list);
  const on = !isFavourite(choices, account, list);
  const without = (entries: readonly string[]) => entries.filter((other) => other !== entry);
  const marks = on && !account ? [...choices.favourites, entry] : without(choices.favourites);
  return { on, choices: { ...choices, favourites: marks }, account: account && (on ? [...account, entry] : without(account)) };
}

/**
 * Marks of this computer that belong in the account. Only those of lists that are here:
 * the others are of another workspace, whose turn comes when it is shown, or are gone.
 */
export const marksToMove = (suggestions: CaptureSuggestions, views: readonly SavedView[], choices: SidebarChoices): string[] =>
  favouriteLists(suggestions, views, choices, null).map(favourite);

/** What the star and the menu say they do. */
export const favouriteText = (on: boolean) => (on ? "Remove from Favourites" : "Add to Favourites");

export type TreeRow = {
  project: CaptureProject;
  depth: number;
  parent: boolean;
  folded: boolean;
  /** Open tasks; a folded project counts its sub-projects too. */
  count: number;
};

function childrenOf(projects: readonly CaptureProject[]): Map<string | null, CaptureProject[]> {
  const known = new Set(projects.map((project) => project.id));
  const children = new Map<string | null, CaptureProject[]>();
  for (const project of projects) {
    const parent = project.parentId && known.has(project.parentId) ? project.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), project]);
  }
  return children;
}

export function projectTree(projects: readonly CaptureProject[], counts: Record<string, number>, folded: ReadonlySet<string>): TreeRow[] {
  const children = childrenOf(projects);
  const rows: TreeRow[] = [];
  const total = (id: string): number => (counts[id] ?? 0) + (children.get(id) ?? []).reduce((sum, child) => sum + total(child.id), 0);
  const walk = (parent: string | null, depth: number) => {
    for (const project of children.get(parent) ?? []) {
      const under = (children.get(project.id) ?? []).length > 0;
      const closed = under && folded.has(project.id);
      rows.push({ project, depth, parent: under, folded: closed, count: closed ? total(project.id) : counts[project.id] ?? 0 });
      if (!closed) walk(project.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

/** The ids of a project and the others under the same parent, in the order the sidebar lists them. */
export function siblingIds(projects: readonly CaptureProject[], id: string): { id: string }[] {
  const children = childrenOf(projects);
  for (const group of children.values()) if (group.some((project) => project.id === id)) return group.map((project) => ({ id: project.id }));
  return [];
}

export function subProjects(projects: readonly CaptureProject[], id: string): CaptureProject[] {
  return childrenOf(projects).get(id) ?? [];
}

/** Whether an open list goes away with one that was archived or deleted: it is that one, or a project somewhere under it. */
export function goesWith(projects: readonly CaptureProject[], open: ListRef | null, gone: ListRef): boolean {
  if (!open || open.kind !== gone.kind) return false;
  if (open.id === gone.id) return true;
  return gone.kind === "project" && subProjects(projects, gone.id).some((child) => goesWith(projects, open, { kind: "project", id: child.id }));
}

export type ListAction = "rename" | "favourite" | "archive" | "delete";

/** What the sidebar's menu offers on a list. A saved view is changed in OpenTodo. */
export function listActions(kind: ListRef["kind"]): readonly ListAction[] {
  if (kind === "view") return ["favourite"];
  return kind === "project" ? ["rename", "favourite", "archive", "delete"] : ["rename", "favourite", "delete"];
}

/** "Work › Design". */
export function pathText(projects: readonly CaptureProject[], id: string): string {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const project = byId.get(id);
  return project ? [...projectPath(project, byId), project].map((part) => part.name).join(" › ") : "";
}

export type Found = ListRef & { name: string; color: string | null };

export function findLists(suggestions: CaptureSuggestions, views: readonly SavedView[], finding: Finding, text: string): Found[] {
  const query = foldName(text);
  const projects: Found[] = finding !== "find" && finding !== "projects" ? [] : projectTree(suggestions.projects, {}, new Set())
    .map(({ project }) => ({ kind: "project" as const, id: project.id, name: pathText(suggestions.projects, project.id), color: project.color }));
  const labels: Found[] = finding !== "find" && finding !== "labels" ? [] : suggestions.labels
    .map((label) => ({ kind: "label" as const, id: label.id, name: label.name, color: label.color }));
  const saved: Found[] = finding !== "find" && finding !== "views" ? [] : views
    .map((view) => ({ kind: "view" as const, id: view.id, name: view.name, color: view.color }));
  return [...projects, ...labels, ...saved].filter((found) => foldName(found.name).includes(query));
}

const listsOf = (suggestions: CaptureSuggestions, views: readonly SavedView[], kind: ListRef["kind"]): readonly { id: string; name: string; color: string | null }[] =>
  (kind === "project" ? suggestions.projects : kind === "label" ? suggestions.labels : views);

/**
 * The favourites that exist here: the account's, in OpenTodo's order, then marks not moved there yet.
 * One that is missing, such as another workspace's, stays stored.
 */
export function favouriteLists(suggestions: CaptureSuggestions, views: readonly SavedView[], choices: SidebarChoices, account: readonly string[] | null): Found[] {
  return [...new Set([...(account ?? []), ...choices.favourites])].flatMap((entry) => {
    const [kind, id] = [entry.slice(0, entry.indexOf(":")), entry.slice(entry.indexOf(":") + 1)];
    if (kind !== "project" && kind !== "label" && kind !== "view") return [];
    const item = listsOf(suggestions, views, kind).find((other) => other.id === id);
    return item ? [{ kind, id, name: item.name, color: item.color }] : [];
  });
}

/** The words that file a Quick Add line into a list, as typing its name would. A saved view has none: its filter is not a place. */
export function listToken(suggestions: CaptureSuggestions, list: ListRef): string | undefined {
  if (list.kind === "view") return undefined;
  const entry = (list.kind === "project" ? suggestions.projects : suggestions.labels).find((item) => item.id === list.id);
  if (!entry) return undefined;
  const token = { kind: list.kind, start: 0, end: 0, query: entry.name };
  const alone = { projects: suggestions.projects, labels: suggestions.labels };
  const found = suggestionsForToken(token, alone, Number.MAX_SAFE_INTEGER).find((item) => item.id === list.id);
  if (found) return found.token;
  return list.kind === "label" ? `@${entry.name.trim().replace(/\s+/g, "-")}` : `#${entry.name.replace(/\s+/g, "")}`;
}
