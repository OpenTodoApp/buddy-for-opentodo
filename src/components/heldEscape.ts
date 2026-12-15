/** True for an Escape that is only the key repeating, not a new press. */
export function isHeldEscape(event: { key: string; repeat: boolean }): boolean {
  return event.key === "Escape" && event.repeat;
}

/**
 * Drops repeated Escape events before any page sees them. A key held down, or
 * repeated by the compositor, must never go back a page: it closed Settings
 * the moment it opened (issue 80).
 */
export function ignoreHeldEscape(target: Pick<Window, "addEventListener">, note?: (message: string) => void): void {
  if (note) {
    // Temporary diagnostics for issue 80: every Escape, and whether it was held. No content.
    target.addEventListener("keyup", (event) => {
      if (event.key === "Escape") note("esc keyup");
    }, true);
  }
  target.addEventListener(
    "keydown",
    (event) => {
      if (note && event.key === "Escape") {
        const tag = event.target instanceof Element ? event.target.tagName.toLowerCase() : "other";
        note(`esc keydown repeat=${event.repeat} dropped=${isHeldEscape(event)} prevented=${event.defaultPrevented} target=${tag}`);
      }
      if (!isHeldEscape(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}
