import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState } from "react";
import { Choice } from "./Choice";
import { chosenOptions, fieldText, fieldValue, toggledOptions, type FieldRow } from "./customFieldsModel";

type Props = {
  taskId: string;
  onProblem: (message: string) => void;
};

/** The custom fields that apply to a task, edited one value at a time. */
export function CustomFields({ taskId, onProblem }: Props) {
  const [rows, setRows] = useState<FieldRow[] | null>(null);

  useEffect(() => {
    let current = true;
    // A task without fields, or a server without them, shows nothing.
    void invoke<FieldRow[]>("task_fields", { taskId })
      .then((list) => current && setRows(list))
      .catch(() => current && setRows([]));
    return () => { current = false; };
  }, [taskId]);

  if (!rows || rows.length === 0) return null;

  const save = async (row: FieldRow, value: FieldRow["value"]): Promise<boolean> => {
    try {
      const kept = await invoke<FieldRow["value"]>("set_task_field", { taskId, fieldId: row.id, value });
      setRows((list) => list && list.map((other) => (other.id === row.id ? { ...other, value: kept } : other)));
      return true;
    } catch (reason) {
      onProblem(typeof reason === "string" ? reason : `Could not save ${row.name}.`);
      return false;
    }
  };

  return (
    <section className="task-fields" aria-label="Fields">
      {rows.map((row) => <FieldLine key={row.id} row={row} save={save} onProblem={onProblem} />)}
    </section>
  );
}

function FieldLine({ row, save, onProblem }: {
  row: FieldRow;
  save: (row: FieldRow, value: FieldRow["value"]) => Promise<boolean>;
  onProblem: (message: string) => void;
}) {
  const labelId = useId();
  const [text, setText] = useState(fieldText(row.value));
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(fieldText(row.value)), [row.value]);

  const send = async (value: FieldRow["value"]) => {
    setBusy(true);
    const saved = await save(row, value);
    // What OpenTodo refused is not left looking saved.
    if (!saved) setText(fieldText(row.value));
    setBusy(false);
  };

  const commit = () => {
    if (busy) return;
    const value = fieldValue(row.kind, text);
    if (value === undefined) {
      onProblem(`${row.name} needs a number.`);
      setText(fieldText(row.value));
      return;
    }
    if (value === row.value || (value === null && row.value === null)) return;
    void send(value);
  };

  return (
    <div className="field-line">
      <span id={labelId} className="field-name">{row.name}</span>
      {row.kind === "checkbox" ? (
        <input
          type="checkbox"
          aria-labelledby={labelId}
          checked={row.value === true}
          disabled={busy}
          onChange={(event) => void send(event.target.checked ? true : null)}
        />
      ) : row.kind === "choice" ? (
        <Choice
          labelledBy={labelId}
          value={typeof row.value === "string" ? row.value : ""}
          options={[["", "None"], ...row.options.map((option) => [option, option] as const)]}
          disabled={busy}
          onChange={(value) => void send(value === "" ? null : value)}
        />
      ) : row.kind === "choices" ? (
        <SeveralChoices row={row} labelledBy={labelId} save={save} />
      ) : (
        <input
          className="picker-input"
          aria-labelledby={labelId}
          type={row.kind === "date" ? "date" : row.kind === "number" ? "text" : row.kind === "link" ? "url" : "text"}
          inputMode={row.kind === "number" ? "decimal" : undefined}
          value={text}
          maxLength={2000}
          disabled={busy}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              commit();
            }
          }}
        />
      )}
    </div>
  );
}

/** A multiple choice: options picked one after another, saved in that order. */
function SeveralChoices({ row, labelledBy, save }: {
  row: FieldRow;
  labelledBy: string;
  save: (row: FieldRow, value: FieldRow["value"]) => Promise<boolean>;
}) {
  const [chosen, setChosen] = useState(() => chosenOptions(row.value));
  // What is on screen now, and what OpenTodo last kept.
  const latest = useRef(chosen);
  const kept = useRef(chosen);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const show = (options: string[]) => {
    latest.current = options;
    setChosen(options);
  };

  const toggle = (option: string) => {
    const next = toggledOptions(row.options, latest.current, option);
    show(next);
    queue.current = queue.current.then(async () => {
      if (await save(row, next.length > 0 ? next.join("\n") : null)) kept.current = next;
      // What OpenTodo refused is not left looking saved; a later pick is still to be sent.
      else if (latest.current === next) show(kept.current);
    });
  };

  return (
    <Choice
      labelledBy={labelledBy}
      values={chosen}
      empty="None"
      options={row.options.map((option) => [option, option] as const)}
      onChange={toggle}
    />
  );
}
