import assert from "node:assert/strict";
import { test } from "node:test";
import { allowlistLines, allowlistText, sameList } from "../src/components/inboxModel.ts";

test("senders are split by line, comma, or semicolon", () => {
  assert.deepEqual(allowlistLines("a@x.co\n b@y.co, c@z.co;;\n"), ["a@x.co", "b@y.co", "c@z.co"]);
  assert.deepEqual(allowlistLines("  \n"), []);
});

test("a list round-trips and compares without case", () => {
  assert.equal(allowlistText(["a@x.co", "b@y.co"]), "a@x.co\nb@y.co");
  assert.equal(sameList(["A@x.co"], ["a@x.co"]), true);
  assert.equal(sameList(["a@x.co"], []), false);
});
