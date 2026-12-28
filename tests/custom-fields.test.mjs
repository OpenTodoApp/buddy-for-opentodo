import assert from "node:assert/strict";
import { test } from "node:test";
import { chosenOptions, fieldText, fieldValue, toggledOptions } from "../src/components/customFieldsModel.ts";

test("a stored value shows as text, and a checkbox shows none", () => {
  assert.equal(fieldText(120), "120");
  assert.equal(fieldText("Acme"), "Acme");
  assert.equal(fieldText(null), "");
  assert.equal(fieldText(true), "");
});

test("an empty input clears the field", () => {
  assert.equal(fieldValue("text", "  "), null);
  assert.equal(fieldValue("number", ""), null);
});

test("text, dates, links, and choices go as typed, trimmed", () => {
  assert.equal(fieldValue("text", " Acme "), "Acme");
  assert.equal(fieldValue("date", "2026-12-24"), "2026-12-24");
  assert.equal(fieldValue("link", "https://example.com"), "https://example.com");
});

test("a number is a finite number, or is refused", () => {
  assert.equal(fieldValue("number", "12.5"), 12.5);
  assert.equal(fieldValue("number", "0"), 0);
  assert.equal(fieldValue("number", "abc"), undefined);
  assert.equal(fieldValue("number", "Infinity"), undefined);
});

test("a multiple choice is stored one option per line", () => {
  assert.deepEqual(chosenOptions("Anna\nLuca"), ["Anna", "Luca"]);
  assert.deepEqual(chosenOptions(null), []);
});

test("picking options keeps the order of the field", () => {
  const options = ["Anna", "Luca", "Mia"];
  assert.deepEqual(toggledOptions(options, ["Mia"], "Anna"), ["Anna", "Mia"]);
  assert.deepEqual(toggledOptions(options, ["Anna", "Mia"], "Anna"), ["Mia"]);
  assert.deepEqual(toggledOptions(options, ["Mia"], "Mia"), []);
});

test("an option the field no longer has is not sent back", () => {
  assert.deepEqual(toggledOptions(["Anna", "Luca"], ["Gone", "Anna"], "Luca"), ["Anna", "Luca"]);
});
