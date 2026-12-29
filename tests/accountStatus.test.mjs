import assert from "node:assert/strict";
import { test } from "node:test";
import { keepsLines } from "../src/components/accountStatus.ts";

const account = { serverOrigin: "https://todo.example.com", scope: "full", encrypted: true, locked: false, serverReadsLines: false };

test("only an encrypted account keeps its lines from the server, until the user allows it", () => {
  assert.equal(keepsLines(account), true);
  assert.equal(keepsLines({ ...account, serverReadsLines: true }), false);
  assert.equal(keepsLines({ ...account, encrypted: false }), false);
  assert.equal(keepsLines(null), false);
});
