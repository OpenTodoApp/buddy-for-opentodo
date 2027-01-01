import { useEffect, useRef, useState, type KeyboardEvent } from "react";

type Value = string | number;

/**
 * One choice among a few, listed inside the page, or several with `values`: the
 * list then stays open and each press reports the option to add or take off. The system's own menu of a
 * select cannot be clicked in the floating panel over a full-screen app.
 */
export function Choice<T extends Value>({ labelledBy, value, values, empty = "", options, disabled = false, onChange }: {
  labelledBy: string;
  value?: T;
  values?: readonly T[];
  /** What the button says while nothing is chosen. */
  empty?: string;
  options: readonly (readonly [T, string])[];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const list = root.current?.querySelector<HTMLElement>("[role=listbox]");
    const first = list?.querySelector<HTMLElement>("[aria-selected=true]") ?? list?.querySelector<HTMLElement>("[role=option]");
    first?.focus({ preventScroll: true });
    list?.scrollIntoView({ block: "nearest" });
    first?.scrollIntoView({ block: "nearest" });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [open]);

  const chosen = (option: T) => (values ? values.includes(option) : option === value);
  const label = (option: T) => options.find(([other]) => other === option)?.[1] ?? String(option);
  const summary = values ? values.map(label).join(", ") : options.find(([option]) => option === value)?.[1];

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  const keys = (event: KeyboardEvent) => {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === "Escape" || event.key === "Tab") {
      // Escape closes the list, not the page.
      if (event.key === "Escape") event.preventDefault();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = [...(root.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowDown" ? 1 : -1);
      items[Math.max(0, Math.min(items.length - 1, at))]?.focus();
    }
  };

  return (
    <div className="choice" ref={root} onKeyDown={keys}>
      <button ref={button} type="button" className="settings-select" aria-haspopup="listbox" aria-expanded={open} aria-describedby={labelledBy} disabled={disabled} onClick={() => setOpen(!open)}>
        <span title={values && summary}>{summary || empty}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <ul role="listbox" aria-multiselectable={values ? true : undefined} aria-labelledby={labelledBy}>
          {options.map(([option, label]) => (
            <li key={option} role="presentation">
              <button type="button" role="option" aria-selected={chosen(option)} onClick={() => {
                if (!values) close();
                if (values || option !== value) onChange(option);
              }}>{label}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
