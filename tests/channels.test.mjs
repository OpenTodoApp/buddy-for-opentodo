import assert from "node:assert/strict";
import { test } from "node:test";
import { draftOf, eventsText, fieldsOf, hostOf, missing, newDraft, statusText } from "../src/components/channelsModel.ts";

const channel = (extra = {}) => ({ id: "c1", kind: "gotify", name: "Home", url: "https://g.example/path?x=1", topic: "", events: ["reminder", "page"], includeTitles: false, enabled: true, disabledReason: null, tokenSet: true, userKeySet: false, secretSet: false, lastOkAt: 5, lastError: null, ...extra });

test("each kind shows only the inputs it has", () => {
  assert.deepEqual(fieldsOf("ntfy"), { url: true, topic: true, token: true, userKey: false });
  assert.deepEqual(fieldsOf("pushover"), { url: false, topic: false, token: true, userKey: true });
  assert.equal(fieldsOf("webhook").token, false);
});

test("an existing channel comes back without secrets", () => {
  const draft = draftOf(channel());
  assert.equal(draft.token, "");
  assert.equal(draft.userKey, "");
  assert.equal(draft.id, "c1");
});

test("a list shows the host of an address and no more", () => {
  assert.equal(hostOf("https://g.example/path?x=1"), "g.example");
  assert.equal(hostOf("not a url"), "");
});

test("the status line says whether a channel works", () => {
  assert.equal(statusText(channel()), "Working");
  assert.equal(statusText(channel({ lastOkAt: null })), "On, nothing sent yet");
  assert.equal(statusText(channel({ lastError: "timeout" })), "Last message failed: timeout");
  assert.match(statusText(channel({ enabled: false, disabledReason: "too_many_failures" })), /^Off: turned off after 20/);
});

test("events are named", () => {
  assert.equal(eventsText(["reminder", "mentioned"]), "Reminders, Mentions");
  assert.equal(eventsText([]), "No events");
});

test("a new channel must have what its kind needs", () => {
  assert.equal(missing({ ...newDraft("ntfy"), name: "Phone" }), "ntfy needs a topic.");
  assert.equal(missing({ ...newDraft("ntfy"), name: "Phone", topic: "mine" }), null);
  assert.match(missing({ ...newDraft("pushover"), name: "P", token: "a" }), /user key/);
  assert.match(missing({ ...newDraft("webhook"), name: "W" }), /address/);
  assert.equal(missing({ ...newDraft("webhook"), name: " " }), "Give the channel a name.");
  assert.equal(missing({ ...newDraft("webhook"), name: "W", url: "https://x", events: [] }), "Choose at least one event.");
});

test("changing a channel needs no secret again", () => {
  assert.equal(missing({ ...draftOf(channel()), name: "Home" }), null);
});
