import assert from "node:assert/strict";
import { test } from "node:test";
import { dayOf, journalAnchor, journalFlow, nextWritten } from "../src/components/notesModel.ts";

const row = (id, title, day = null) => ({ id, title, excerpt: "", projectId: null, workspaceId: null, labels: [], createdAt: 0, day });

test("takes the day from the web's daily note or from Buddy's titled one", () => {
  assert.equal(dayOf(row("a", "2026-12-10", "2026-12-10")), "2026-12-10");
  assert.equal(dayOf(row("b", "Daily · 2026-12-11")), "2026-12-11");
  assert.equal(dayOf(row("c", "Daily · yesterday")), null);
  assert.equal(dayOf(row("d", "Plan")), null);
});

test("lays out the days from the newest, with today always and quiet days folded", () => {
  const flow = journalFlow([row("a", "x", "2026-12-10"), row("b", "Daily · 2026-12-07"), row("c", "Meeting")], "2026-12-13");
  assert.deepEqual(flow.map((item) => (item.kind === "day" ? item.day : `${item.from}..${item.to}`)), [
    "2026-12-13", "2026-12-11..2026-12-12", "2026-12-10", "2026-12-08..2026-12-09", "2026-12-07",
  ]);
  assert.equal(flow[1].count, 2);
  assert.deepEqual(flow[0].notes, []);
});

test("lists the web's note of a day before Buddy's", () => {
  const flow = journalFlow([row("b", "Daily · 2026-12-10"), row("a", "2026-12-10", "2026-12-10")], "2026-12-10");
  assert.deepEqual(flow[0].notes.map((note) => note.id), ["a", "b"]);
});

test("finds where a day is shown", () => {
  const flow = journalFlow([row("a", "x", "2026-12-10")], "2026-12-13");
  assert.equal(journalAnchor(flow, "2026-12-13"), "journal-2026-12-13");
  assert.equal(journalAnchor(flow, "2026-12-12"), "journal-quiet-2026-12-11");
  assert.equal(journalAnchor(flow, "2026-11-01"), null);
});

test("moves between written days", () => {
  const flow = journalFlow([row("a", "x", "2026-12-10"), row("b", "x", "2026-12-07")], "2026-12-13");
  assert.equal(nextWritten(flow, "2026-12-13", true), "2026-12-10");
  assert.equal(nextWritten(flow, "2026-12-10", true), "2026-12-07");
  assert.equal(nextWritten(flow, "2026-12-07", true), null);
  assert.equal(nextWritten(flow, "2026-12-08", false), "2026-12-10");
  assert.equal(nextWritten(flow, "2026-12-12", true), "2026-12-10");
});
