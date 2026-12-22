import { invoke } from "@tauri-apps/api/core";
import { foldName } from "./captureSuggestions";
import type { LinkTarget } from "./linkModel";
import type { NoteRow } from "./notesModel";
import { PRIORITY_HUES } from "./SearchPanel";

type Project = { id: string; name: string; color?: string | null };

/** What `[[` offers while a note is written: tasks, other notes, and projects, named by their project. */
export async function findNoteLinks(query: string, projects: readonly Project[], notes: readonly NoteRow[], current: string | null): Promise<LinkTarget[]> {
  const found = await invoke<{ tasks: { id: string; title: string; completed: boolean; priority: number; projectId: string | null }[]; notes: { id: string; title: string }[] }>("look_up", { query });
  const named = (id: string | null | undefined) => projects.find((item) => item.id === id)?.name;
  const wanted = foldName(query.trim());
  return [
    ...found.tasks.slice(0, 6).map((task): LinkTarget => ({ kind: "task", id: task.id, title: task.title, hue: PRIORITY_HUES[task.priority - 1], detail: task.completed ? "Done" : named(task.projectId) })),
    ...found.notes.filter((item) => item.id !== current).slice(0, 6).map((item): LinkTarget => ({ kind: "note", id: item.id, title: item.title, detail: named(notes.find((row) => row.id === item.id)?.projectId) })),
    ...projects.filter((item) => foldName(item.name).includes(wanted)).slice(0, 4).map((item): LinkTarget => ({ kind: "project", id: item.id, title: item.name, color: item.color ?? undefined })),
  ];
}
