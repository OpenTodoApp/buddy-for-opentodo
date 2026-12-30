/** Inputs that hold text. The others, such as a checkbox, would only offer the page's menu. */
const TEXT_FIELD = "textarea, input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=button], [type=submit])";

type Point = { clientX: number; clientY: number };

const within = (rect: DOMRectReadOnly, { clientX, clientY }: Point) =>
  clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;

function onSelectedText(point: Point): boolean {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return false;
  return Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index))
    .some((range) => [...range.getClientRects()].some((rect) => within(rect, point)));
}

/**
 * Hides the web view's own menu, whose Back, Forward, and Reload belong to a browser.
 * Where text can be edited, or some is selected, it stays, for Cut, Copy, Paste, and Select All.
 */
export function hideBrowserMenu(target: Pick<Window, "addEventListener">): void {
  target.addEventListener("contextmenu", (event) => {
    const element = event.target instanceof Element ? event.target : null;
    if (element?.closest(TEXT_FIELD) || (element instanceof HTMLElement && element.isContentEditable)) return;
    if (!onSelectedText(event)) event.preventDefault();
  });
}
