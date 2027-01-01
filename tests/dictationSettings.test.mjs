import assert from "node:assert/strict";
import test from "node:test";
import { DICTATION_LANGUAGES, readDictationLanguage, writeDictationLanguage } from "../src/components/dictationSettings.ts";

test("the dictation language is automatic until one is chosen", () => {
  const saved = new Map();
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  assert.equal(readDictationLanguage(), "auto");
  writeDictationLanguage("de");
  assert.equal(readDictationLanguage(), "de");
  for (const key of saved.keys()) saved.set(key, "xx");
  assert.equal(readDictationLanguage(), "auto");
});

test("every dictation language is a code the server takes", () => {
  for (const [code] of DICTATION_LANGUAGES) assert.match(code, /^[a-z]{2}$/);
});
