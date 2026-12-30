import assert from "node:assert/strict";
import { test } from "node:test";
import { hideBrowserMenu } from "../src/components/browserMenu.ts";

class FakeElement {
  constructor(textField = false, isContentEditable = false) { Object.assign(this, { textField, isContentEditable }); }
  closest() { return this.textField ? this : null; }
}

/** Whether the web view's menu opens on `target`, with the text in `selected` rectangles selected. */
function opens(target, selected = [], at = { clientX: 5, clientY: 5 }) {
  Object.assign(globalThis, {
    Element: FakeElement,
    HTMLElement: FakeElement,
    document: { getSelection: () => ({ isCollapsed: selected.length === 0, rangeCount: 1, getRangeAt: () => ({ getClientRects: () => selected }) }) },
  });
  let listener;
  hideBrowserMenu({ addEventListener: (_type, fn) => { listener = fn; } });
  let open = true;
  listener({ target, ...at, preventDefault: () => { open = false; } });
  return open;
}

test("the web view's menu opens only where text can be edited or is selected", () => {
  const line = { left: 0, top: 0, right: 40, bottom: 10 };
  assert.equal(opens(new FakeElement()), false);
  assert.equal(opens(new FakeElement(true)), true);
  assert.equal(opens(new FakeElement(false, true)), true);
  assert.equal(opens(new FakeElement(), [line]), true);
  assert.equal(opens(new FakeElement(), [line], { clientX: 5, clientY: 50 }), false);
});
