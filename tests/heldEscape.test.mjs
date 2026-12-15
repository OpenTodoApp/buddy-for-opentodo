import assert from "node:assert/strict";
import test from "node:test";
import { ignoreHeldEscape, isHeldEscape } from "../src/components/heldEscape.ts";

test("only a repeating Escape is held", () => {
  assert.equal(isHeldEscape({ key: "Escape", repeat: true }), true);
  assert.equal(isHeldEscape({ key: "Escape", repeat: false }), false);
  assert.equal(isHeldEscape({ key: "a", repeat: true }), false);
});

test("swallows a repeating Escape and lets a new press through", () => {
  let listener;
  ignoreHeldEscape({ addEventListener: (_type, fn) => { listener = fn; } });
  const swallowed = [];
  const make = (key, repeat) => ({ key, repeat, preventDefault: () => swallowed.push("p"), stopImmediatePropagation: () => swallowed.push("s") });
  listener(make("Escape", false));
  assert.deepEqual(swallowed, []);
  listener(make("Escape", true));
  assert.deepEqual(swallowed, ["p", "s"]);
});
