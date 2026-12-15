import assert from "node:assert/strict";
import { test } from "node:test";
import { draftOf, errorText, missing, newDraft, statusText } from "../src/components/feedsModel.ts";

const feed = (extra = {}) => ({ id: "f1", name: "Team", color: "#ff0000", enabled: true, host: "cal.example.org", eventCount: 4, lastSuccessAt: 5, lastError: null, stoppedReason: null, warnings: [], ...extra });

test("an existing calendar comes back without its address", () => {
  assert.equal(draftOf(feed()).url, "");
  assert.equal(draftOf(feed()).id, "f1");
});

test("errors are said in words", () => {
  assert.equal(errorText("http_404"), "the server answered 404");
  assert.equal(errorText("private_target"), "the address is on a private network");
  assert.equal(errorText("some_new_code"), "some new code");
});

test("the status line says whether a calendar works", () => {
  assert.equal(statusText(feed()), "Up to date · 4 events");
  assert.equal(statusText(feed({ eventCount: 1 })), "Up to date · 1 event");
  assert.equal(statusText(feed({ lastSuccessAt: null })), "Not fetched yet");
  assert.equal(statusText(feed({ enabled: false })), "Off");
  assert.equal(statusText(feed({ lastError: "timeout" })), "Last update failed: the calendar took too long to answer");
  assert.equal(statusText(feed({ stoppedReason: "private_target" })), "Stopped: the address is on a private network");
});

test("a new calendar needs an address, a change does not", () => {
  assert.equal(missing(newDraft()), "Enter the calendar's address.");
  assert.equal(missing({ ...newDraft(), url: "https://x.org/a.ics" }), null);
  assert.equal(missing(draftOf(feed())), null);
});
