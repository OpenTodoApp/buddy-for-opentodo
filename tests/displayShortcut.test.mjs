import assert from "node:assert/strict";
import test from "node:test";
import { displayShortcut } from "../src/components/platform.ts";

test("a shortcut is written with the keys of the system", () => {
  assert.equal(displayShortcut("shift+super+Space", "mac"), "⌘ ⇧ Space");
  assert.equal(displayShortcut("shift+control+Space", "windows"), "Ctrl + Shift + Space");
  assert.equal(displayShortcut("alt+super+KeyJ", "windows"), "Win + Alt + J");
  assert.equal(displayShortcut("alt+super+Digit1", "linux"), "Super + Alt + 1");
});

test("other spellings and symbol keys are read too", () => {
  assert.equal(displayShortcut("Option+Ctrl+Slash", "mac"), "⌃ ⌥ /");
  assert.equal(displayShortcut("control+F15", "windows"), "Ctrl + F15");
});
