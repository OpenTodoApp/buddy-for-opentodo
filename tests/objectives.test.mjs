import assert from "node:assert/strict";
import { test } from "node:test";
import { applied, canAdd, cleanTitle, endOf, inPeriod, nearPosition, pageGroups, periodsOf, periodText, reversed, steppedPosition, stripGroups } from "../src/components/objectivesModel.ts";

const objective = (id, extra) => ({ id, title: id, period: "2026-W52", position: 0, doneAt: 0, createdAt: 0, ...extra });

test("names the periods as OpenTodo does", () => {
  assert.deepEqual(periodsOf("2026-12-22", 1), { quarter: "2026-Q4", week: "2026-W52", nextWeek: "2026-W53", lastQuarter: "2026-Q3", lastWeek: "2026-W51" });
  // A week that starts on Sunday is named by the Monday inside it.
  assert.equal(periodsOf("2026-11-01", 0).week, "2026-W45");
  assert.equal(periodsOf("2026-11-01", 1).week, "2026-W44");
  const january = periodsOf("2027-01-04", 1);
  assert.deepEqual([january.week, january.lastWeek, january.quarter, january.lastQuarter], ["2027-W01", "2026-W53", "2027-Q1", "2026-Q4"]);
  // 1 January 2027 is still in the last week of 2026.
  assert.equal(periodsOf("2027-01-01", 1).week, "2026-W53");
});

test("writes a period for people", () => {
  assert.equal(periodText("2026-Q4"), "Q4 2026");
  assert.equal(periodText("2026-W52"), "Dec 21 – 27");
  assert.equal(periodText("2026-W53"), "Dec 28 – Jan 3");
  assert.equal(periodText("2027-W01"), "Jan 4 – 10");
});

test("offers next week above the Plan only when it begins there", () => {
  const names = (start) => stripGroups("2026-12-22", start, 1).map((group) => group.name);
  assert.deepEqual(names("2026-12-22"), ["This quarter", "This week"]);
  assert.deepEqual(names("2026-12-29"), ["This quarter", "This week", "Next week"]);
  assert.deepEqual(names("2027-01-12"), ["This quarter", "This week"]);
  assert.deepEqual(pageGroups("2026-12-22", 1).map((group) => group.before?.period), ["2026-Q3", "2026-W51", undefined]);
});

test("counts only the open ones against the limit", () => {
  const five = ["a", "b", "c", "d", "e"].map((id) => objective(id));
  assert.equal(canAdd(five, "2026-W52"), false);
  assert.equal(canAdd([objective("a", { doneAt: 9 }), ...five.slice(1)], "2026-W52"), true);
  assert.equal(canAdd(five, "2026-W53"), true);
});

test("moves one place by writing one position", () => {
  const items = [objective("a", { position: 1024 }), objective("b", { position: 2048 }), objective("c", { position: 3072 }), objective("x", { period: "2026-Q4", position: 1500 })];
  const order = (id, by) => inPeriod(applied(items, { action: "place", id, position: steppedPosition(items, id, by) }), "2026-W52").map((item) => item.id).join("");
  assert.equal(order("a", 1), "bac");
  assert.equal(order("b", 1), "acb");
  assert.equal(order("c", -1), "acb");
  assert.equal(order("b", -1), "bac");
  assert.equal(steppedPosition(items, "a", -1), null);
  assert.equal(steppedPosition(items, "c", 1), null);
  const dropped = (id, target, after) => {
    const position = nearPosition(items, id, target, after);
    return position === null ? null : inPeriod(applied(items, { action: "place", id, position }), "2026-W52").map((item) => item.id).join("");
  };
  assert.equal(dropped("a", "c", true), "bca");
  assert.equal(dropped("a", "c", false), "bac");
  assert.equal(dropped("c", "a", false), "cab");
  assert.equal(dropped("a", "b", false), null);
  assert.equal(dropped("a", "a", true), null);
  assert.equal(dropped("a", "x", true), null);
  assert.equal(endOf(items, "2026-W52"), 4096);
  assert.equal(endOf(items, "2026-W53"), 1024);
});

test("takes every change back", () => {
  const before = objective("a", { title: "Ship", position: 7 });
  const changes = [
    { action: "rename", id: "a", title: "Ship it" },
    { action: "finish", id: "a", doneAt: 12 },
    { action: "place", id: "a", position: 99 },
    { action: "carry", id: "a", period: "2026-W53", position: 1024 },
  ];
  for (const change of changes) {
    const after = applied([before], change);
    assert.notDeepEqual(after, [before]);
    assert.deepEqual(applied(after, reversed(change, before, "a")), [before]);
  }
  assert.deepEqual(reversed({ action: "add", title: "New", period: "2026-Q4" }, undefined, "n"), { action: "drop", id: "n" });
  assert.deepEqual(reversed({ action: "drop", id: "a" }, before, "a"), { action: "restore", id: "a" });
});

test("keeps a title on one line and within the limit", () => {
  assert.equal(cleanTitle("  Ship \n it "), "Ship it");
  assert.equal(cleanTitle("x".repeat(200)).length, 140);
});
