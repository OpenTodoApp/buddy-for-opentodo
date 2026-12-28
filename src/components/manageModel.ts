import { foldName, type CaptureSuggestions } from "./captureSuggestions.ts";

export const LIST_COLORS = [
  { name: "Slate", hex: "#64748b" },
  { name: "Red", hex: "#dc2626" },
  { name: "Orange", hex: "#ea580c" },
  { name: "Amber", hex: "#d97706" },
  { name: "Green", hex: "#16a34a" },
  { name: "Teal", hex: "#0d9488" },
  { name: "Blue", hex: "#2563eb" },
  { name: "Violet", hex: "#7c3aed" },
  { name: "Pink", hex: "#db2777" },
] as const;

export type ListForm = {
  title: string;
  /** What is being edited; none while creating. */
  id?: string;
  name: string;
  /** None for a section, which has no colour here. */
  color: string | null;
  note?: string;
  archivable?: boolean;
  /** Archiving a section, which comes back here, so it is not asked about. */
  shelvable?: boolean;
  /** Deleting it, which the window asks about first. */
  removable?: { kind: "project" | "label" | "section"; warning: string };
  /** What the sidebar's menu opened it for. Archiving and deleting only ask, without the name. */
  from?: "rename" | "archive" | "delete";
  /** Names it may not take. */
  taken: string[];
  change: (name: string, color: string | undefined) => Record<string, unknown>;
};

export function formProblem(form: Pick<ListForm, "taken">, name: string): string {
  const wanted = foldName(name.trim());
  if (!wanted) return "Enter a name.";
  return form.taken.some((other) => foldName(other) === wanted) ? "That name is already in use." : "";
}

const others = (items: readonly { id: string; name: string }[], id?: string) => items.filter((item) => item.id !== id).map((item) => item.name);

/** `elsewhere` is true when the workspace shown is not the default one. */
export function newProject(elsewhere: boolean): ListForm {
  return {
    title: "New project",
    name: "",
    color: LIST_COLORS[0].hex,
    note: elsewhere ? "OpenTodo creates it in your default workspace." : undefined,
    taken: [],
    change: (name, color) => ({ action: "createProject", name, color }),
  };
}

export function newLabel(suggestions: CaptureSuggestions, workspace: string | undefined): ListForm {
  return {
    title: "New label",
    name: "",
    color: LIST_COLORS[0].hex,
    taken: others(suggestions.labels),
    change: (name, color) => ({ action: "createLabel", name, color, workspace }),
  };
}

export function editList(suggestions: CaptureSuggestions, kind: "project" | "label", id: string): ListForm | null {
  const items = kind === "project" ? suggestions.projects : suggestions.labels;
  const item = items.find((entry) => entry.id === id);
  if (!item) return null;
  return {
    title: kind === "project" ? "Edit project" : "Edit label",
    id,
    name: item.name,
    color: item.color ?? "",
    archivable: kind === "project",
    removable: kind === "project"
      ? { kind, warning: `Move “${item.name}” to the OpenTodo Trash? Its tasks are hidden until you restore it from the Trash.` }
      : { kind, warning: `Delete the label “${item.name}”? Its tasks keep their other labels. This cannot be undone here.` },
    // Projects may share a name; labels may not.
    taken: kind === "label" ? others(items, id) : [],
    change: (name, color) => ({ action: kind === "project" ? "editProject" : "editLabel", id, name, color }),
  };
}

export function newSection(projectId: string): ListForm {
  return { title: "New section", name: "", color: null, taken: [], change: (name) => ({ action: "createSection", projectId, name }) };
}

export function renameSection(id: string, name: string, shelvable = false): ListForm {
  return { title: "Rename section", id, name, color: null, shelvable, taken: [], removable: { kind: "section", warning: `Delete the section “${name}”? Its open tasks stay in the project, under No section. This cannot be undone here.` }, change: (next) => ({ action: "renameSection", id, name: next }) };
}
