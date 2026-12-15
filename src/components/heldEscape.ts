/** True for an Escape that is only the key repeating, not a new press. */
export function isHeldEscape(event: { key: string; repeat: boolean }): boolean {
  return event.key === "Escape" && event.repeat;
}

/**
 * Drops repeated Escape events before any page sees them. A key held down, or
 * repeated by the compositor, must never go back a page: it closed Settings
 * the moment it opened (issue 80).
 */
export function ignoreHeldEscape(target: Pick<Window, "addEventListener">): void {
  target.addEventListener(
    "keydown",
    (event) => {
      if (!isHeldEscape(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}
