import assert from "node:assert/strict";
import test from "node:test";
import { backName, originOnMove, originOnRequest } from "../src/components/settingsOrigin.ts";

test("Settings asked for from the tray has nothing to go back to", () => {
  const origin = originOnRequest(false);
  assert.equal(origin, "direct");
  assert.equal(backName(origin, false, true), null);
});

test("a visit to Account keeps where Settings was opened from", () => {
  for (const origin of ["direct", "planner", "plannerWindow", "quickAdd"]) {
    const account = originOnMove(origin, "settings", "account");
    assert.equal(backName(account, true, true), "Settings");
    assert.equal(originOnMove(account, "account", "settings"), origin);
  }
});

test("Settings opened inside the window goes back to the page it covered", () => {
  assert.equal(backName(originOnMove("direct", null, "settings"), false, true), "Quick Add");
  assert.equal(backName(originOnMove("direct", "planner", "settings"), false, true), "Planner");
});

test("Settings opened from the Planner's own window goes back to it", () => {
  assert.equal(originOnRequest(true), "plannerWindow");
  assert.equal(backName("plannerWindow", false, true), "Planner");
});
