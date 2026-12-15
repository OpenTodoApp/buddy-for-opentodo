import assert from "node:assert/strict";
import { test } from "node:test";
import { scopeText, usedText } from "../src/components/appsModel.ts";

const app = (extra = {}) => ({ id: "a", kind: "ai", name: "Gemini", scope: "agent", allWorkspaces: true, createdAt: 0, lastUsedAt: null, ...extra });

test("an AI app says what it may do", () => {
  assert.equal(scopeText(app()), "Can read and change");
  assert.equal(scopeText(app({ scope: "read" })), "Can read");
  assert.equal(scopeText(app({ allWorkspaces: false })), "Can read and change some workspaces");
  assert.equal(scopeText(app({ kind: "app" })), "");
});

test("last use is said in days", () => {
  const now = 10 * 86_400_000;
  assert.equal(usedText(app(), now), "Never used");
  assert.equal(usedText(app({ lastUsedAt: now - 1000 }), now), "Used today");
  assert.equal(usedText(app({ lastUsedAt: now - 86_400_000 }), now), "Used yesterday");
  assert.equal(usedText(app({ lastUsedAt: now - 5 * 86_400_000 }), now), "Used 5 days ago");
});
