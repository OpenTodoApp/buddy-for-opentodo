import assert from "node:assert/strict";
import { test } from "node:test";
import { HOURS, WEEKDAYS, outcomeText, unavailable } from "../src/components/digestModel.ts";

const digest = (extra = {}) => ({ available: true, encryption: false, enabled: true, weekday: 1, hour: 8, timeZone: "UTC", nextSendAt: null, lastOutcome: null, ...extra });

test("the week starts at Sunday as OpenTodo counts it", () => {
  assert.equal(WEEKDAYS[0][1], "Sunday");
  assert.equal(WEEKDAYS.length, 7);
  assert.equal(HOURS.length, 24);
  assert.equal(HOURS[7][1], "07:00");
});

test("it says why a digest cannot be used", () => {
  assert.equal(unavailable(digest()), null);
  assert.match(unavailable(digest({ available: false })), /cannot send e-mail/);
  assert.match(unavailable(digest({ encryption: true })), /end-to-end/);
});

test("outcomes read as words", () => {
  assert.equal(outcomeText("sent"), "sent");
  assert.equal(outcomeText("failed_stage"), "failed stage");
  assert.equal(outcomeText(null), "");
});
