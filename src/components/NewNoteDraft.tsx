import { useRef } from "react";
import { AttachButton, AttachmentChips } from "./AttachmentControls";
import type { CaptureSuggestions } from "./captureSuggestions";
import { titleFromFile } from "./noteAttachments";
import { NoteFiling } from "./NoteFiling";
import type { Attachment } from "./useAttachments";

/** A note not created yet, with the files it will get. The key makes a retry create only one. */
export type FreshNote = { title: string; projectId: string | null; labels: string[]; files: Attachment[]; key: string };

/** The title a new note is created with, or none while there is nothing to create. */
export function freshTitle({ title, files }: FreshNote): string {
  return title.trim() || (files[0] ? titleFromFile(files[0].name) : "");
}

/**
 * A blank note: the title has the cursor, with the project and labels under it.
 * It is created by Enter, or by leaving it with a title or files.
 */
export function NewNoteDraft({ draft, suggestions, elsewhere, busy, onFiles, onChange, onCreate, onDiscard }: {
  draft: FreshNote;
  suggestions: CaptureSuggestions | null;
  /** Whether a note without a project would land in another workspace. */
  elsewhere: boolean;
  /** While it is being created and its files uploaded. */
  busy: boolean;
  onFiles: (files: File[]) => void;
  onChange: (draft: FreshNote) => void;
  onCreate: () => void;
  onDiscard: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const title = freshTitle(draft);
  return (
    <div
      className="note-fresh"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        // Only the window lost the focus: to the file dialog, or to where a file is dragged from.
        if (event.currentTarget.contains(document.activeElement)) return;
        if (title) onCreate();
        else onDiscard();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        onDiscard();
      }}
    >
      <input
        ref={input}
        className="note-title"
        autoFocus
        aria-label="Title of the new note"
        placeholder={title || "Title"}
        maxLength={500}
        readOnly={busy}
        value={draft.title}
        onChange={(event) => onChange({ ...draft, title: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && title) onCreate();
        }}
      />
      {/* The cursor stays in the title while choosing. */}
      <div className="notes-meta" onMouseDown={(event) => event.preventDefault()}>
        <NoteFiling note={draft} suggestions={suggestions} disabled={busy} onChange={(projectId, chosen) => onChange({ ...draft, projectId, labels: chosen })} />
      </div>
      <div className="note-fresh-files" onMouseDown={(event) => event.preventDefault()}>
        <AttachButton className="notes-draw" busy={busy && draft.files.length > 0} disabled={busy} onFiles={onFiles} />
        <AttachmentChips
          attachments={draft.files}
          locked={busy}
          onRemove={(file) => {
            // The button goes away with the file, and must not take the cursor along.
            input.current?.focus();
            onChange({ ...draft, files: draft.files.filter((item) => item.id !== file.id) });
          }}
        />
      </div>
      {elsewhere && !draft.projectId && <p className="search-hint">Without a project, it goes to your default workspace.</p>}
      <p className="note-fresh-body" tabIndex={-1}>Press Enter to start writing.</p>
    </div>
  );
}
