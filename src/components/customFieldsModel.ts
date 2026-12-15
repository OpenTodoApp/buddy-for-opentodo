export type FieldRow = {
  id: string;
  name: string;
  kind: "text" | "number" | "date" | "choice" | "link" | "checkbox";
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
