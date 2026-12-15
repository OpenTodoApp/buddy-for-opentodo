/** The square of a picture that fills a round or square avatar: centred, as large as fits. */
export function coverSquare(width: number, height: number): { x: number; y: number; size: number } {
  const size = Math.min(width, height);
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

/** The first letter of a name, for an avatar without a picture. */
export function initialOf(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toUpperCase() : "?";
}

/** The name as it will be sent, or null when OpenTodo would refuse it. */
export function nameToSend(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "" || [...trimmed].length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(trimmed)) return null;
  return trimmed;
}
