export type FieldRow = {
  id: string;
  name: string;
  kind: "text" | "number" | "date" | "choice" | "choices" | "link" | "checkbox";
  options: string[];
  value: string | number | boolean | null;
};

/** What a field shows in its input: the stored value as text. */
export function fieldText(value: FieldRow["value"]): string {
  return value === null || typeof value === "boolean" ? "" : String(value);
}

/**
 * The value to send for what was typed, `null` to clear, or `undefined` when it
 * cannot be a value of this kind. OpenTodo still checks it against the field.
 */
export function fieldValue(kind: FieldRow["kind"], text: string): string | number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (kind !== "number") return trimmed;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : undefined;
}

/** The chosen options of a multiple choice, which is stored as one per line. */
export function chosenOptions(value: FieldRow["value"]): string[] {
  return typeof value === "string" ? value.split("\n").filter(Boolean) : [];
}

/**
 * The options after one is picked or taken off, in the order of the field, as
 * OpenTodo stores them. One the field no longer has is left out: it would be refused.
 */
export function toggledOptions(options: string[], chosen: string[], option: string): string[] {
  return options.filter((other) => (other === option) !== chosen.includes(other));
}
