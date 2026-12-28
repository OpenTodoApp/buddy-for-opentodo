import { useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formProblem, LIST_COLORS, type ListForm as Form } from "./manageModel";

/** Names and colours a project, label, or section, and archives a project or a section. */
export function ListForm({ form, onSaved, onArchiveSection, onDeleted, onClose }: {
  form: Form;
  onSaved: (id: string, archived: boolean) => void;
  onArchiveSection: (form: Form) => void;
  onDeleted: (form: Form) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(form.name);
  const [color, setColor] = useState(form.color);
  const [archiving, setArchiving] = useState(form.from === "archive");
  const [deleting, setDeleting] = useState(form.from === "delete");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const kept = useRef<HTMLButtonElement>(null);
  const asks = form.from === "archive" || form.from === "delete";
  // The same request may be sent again after a failure without creating twice.
  const request = useRef({ text: "", key: "" });
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (asks) kept.current?.focus();
    else input.current?.select();
    // Opened from the sidebar's menu, the focus goes back to the row.
    if (form.from) return () => before?.focus({ preventScroll: true });
  }, []);
  // A question asked from the menu has no form to go back to.
  const keep = (back: () => void) => (asks ? onClose() : back());

  const send = async (change: Record<string, unknown>, archived = false) => {
    const text = JSON.stringify(change);
    if (request.current.text !== text) request.current = { text, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      onSaved(await invoke<string>("manage_list", { change, requestKey: request.current.key }), archived);
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!form.removable || !form.id) return;
    setBusy(true);
    setError("");
    try {
      await invoke("delete_list", { kind: form.removable.kind, id: form.id });
      onDeleted(form);
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    // Enter in the name does not answer the question.
    if (busy || archiving || deleting) return;
    const problem = formProblem(form, name);
    if (problem) setError(problem);
    else void send(form.change(name.trim(), color === form.color && form.id ? undefined : color ?? undefined));
  };

  return (
    <div className="planner-modal" role="dialog" aria-modal="true" aria-label={form.title} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <form className="capture-card list-form" onSubmit={save}>
        <h2>{asks ? form.name : form.title}</h2>
        {!asks && <input ref={input} type="text" value={name} aria-label="Name" placeholder="Name" maxLength={100} spellCheck={false} onChange={(event) => setName(event.target.value)} />}
        {!asks && form.color !== null && (
          <div className="list-colors" role="radiogroup" aria-label="Colour">
            {LIST_COLORS.map((choice) => (
              <button
                type="button"
                key={choice.hex}
                role="radio"
                aria-checked={choice.hex === color?.toLowerCase()}
                aria-label={choice.name}
                title={choice.name}
                style={{ "--hue": choice.hex } as CSSProperties}
                onClick={() => setColor(choice.hex)}
              />
            ))}
          </div>
        )}
        {form.note && <p>{form.note}</p>}
        {error && <p className="list-error" role="alert">{error}</p>}
        {deleting && form.removable ? (
          <div className="list-actions">
            <span>{form.removable.warning}</span>
            <button type="button" className="list-danger" disabled={busy} onClick={() => void remove()}>Delete</button>
            <button type="button" disabled={busy} ref={kept} onClick={() => keep(() => setDeleting(false))}>Keep</button>
          </div>
        ) : archiving ? (
          <div className="list-actions">
            <span>Archive it and its sub-projects? Bring it back in OpenTodo.</span>
            <button type="button" className="list-danger" disabled={busy} onClick={() => void send({ action: "archiveProject", id: form.id }, true)}>Archive</button>
            <button type="button" disabled={busy} ref={kept} onClick={() => keep(() => setArchiving(false))}>Keep</button>
          </div>
        ) : (
          <div className="list-actions">
            {form.archivable && <button type="button" className="list-archive" disabled={busy} onClick={() => setArchiving(true)}>Archive…</button>}
            {form.shelvable && <button type="button" className="list-archive" disabled={busy} onClick={() => onArchiveSection(form)}>Archive</button>}
            {form.removable && form.id && <button type="button" className="list-archive" disabled={busy} onClick={() => setDeleting(true)}>Delete…</button>}
            <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
            <button type="submit" className="list-save" disabled={busy}>{form.id ? "Save" : "Create"}</button>
          </div>
        )}
      </form>
    </div>
  );
}
