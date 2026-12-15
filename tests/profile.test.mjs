import assert from "node:assert/strict";
import { test } from "node:test";
import { coverSquare, initialOf, nameToSend } from "../src/components/profileModel.ts";

test("a picture is cropped to its largest centred square", () => {
  assert.deepEqual(coverSquare(400, 300), { x: 50, y: 0, size: 300 });
  assert.deepEqual(coverSquare(300, 400), { x: 0, y: 50, size: 300 });
  assert.deepEqual(coverSquare(256, 256), { x: 0, y: 0, size: 256 });
});

test("an avatar without a picture shows the first letter", () => {
  assert.equal(initialOf(" ada"), "A");
  assert.equal(initialOf(""), "?");
  assert.equal(initialOf("😀 smile"), "😀");
});

test("a name is trimmed, 1 to 80 characters, with no control characters", () => {
  assert.equal(nameToSend("  Ada  "), "Ada");
  assert.equal(nameToSend("   "), null);
  assert.equal(nameToSend("a\nb"), null);
  assert.equal(nameToSend("x".repeat(81)), null);
  assert.equal(nameToSend("x".repeat(80)), "x".repeat(80));
});
