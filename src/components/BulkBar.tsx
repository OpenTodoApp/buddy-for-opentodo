import { useState } from "react";
import { suggestionsForToken, type CaptureSuggestions } from "./captureSuggestions";
import { QuickToolbar, type DueChange, type ToolbarMenu } from "./QuickToolbar";
import { useDismiss } from "./useDismiss";

const all = (kind: "project" | "label", suggestions: CaptureSuggestions) => suggestionsForToken({ kind, start: 0, end: 0, query: "" }, suggestions, 100);

/** What to do with the tasks marked in the list, all at once. */
export function BulkBar({ count, suggestions, busy, onComplete, onDue, onPriority, onProject, onLabel, onClear }: {
  count: number;
  suggestions: CaptureSuggestions | null;
  busy: boolean;
  onComplete: () => void;
  onDue: (change: DueChange) => void;
  onPriority: (priority: number) => void;
  /** `null` takes the tasks out of their project. */
  onProject: (id: string | null) => void;
  onLabel: (id: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState<ToolbarMenu | null>(null);
  const root = useDismiss<HTMLDivElement>(open !== null, () => setOpen(null));
  const projects = suggestions ? all("project", suggestions) : [];
  const labels = suggestions ? all("label", suggestions) : [];

  return (
    <div className="bulk-bar" role="toolbar" aria-label="Marked tasks" ref={root}>
      <strong>{count} marked</strong>
      <button type="button" disabled={busy} onClick={onComplete}>Complete</button>
      <QuickToolbar
        open={open}
        disabled={busy || suggestions === null}
        projects={[{ id: "", label: "No project", token: "", color: null }, ...projects]}
        labels={labels}
        isLabelSelected={() => false}
        onOpen={setOpen}
        onDue={(change, close) => {
          if (close) setOpen(null);
          onDue(change);
        }}
        onPriority={(token) => {
          setOpen(null);
          onPriority(Number(token.slice(1)));
        }}
        onProject={(chosen) => {
          setOpen(null);
          onProject(chosen.id || null);
        }}
        onLabel={(label) => {
          setOpen(null);
          onLabel(label.id);
        }}
      />
      <button type="button" onClick={onClear} title="Clear the marks (Esc)">Clear</button>
    </div>
  );
}
