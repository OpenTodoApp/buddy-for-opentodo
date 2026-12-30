import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceId } from "../src/components/deviceId.ts";

test("names this installation once and keeps the name", () => {
  const items = new Map([["buddy.device", "not a name"]]);
  const store = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
  const made = deviceId(store);
  assert.match(made, /^[0-9a-f-]{36}$/);
  assert.equal(deviceId(store), made);
});
