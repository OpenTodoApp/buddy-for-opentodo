import assert from "node:assert/strict";
import test from "node:test";
import { discardFresh, draftOf, editDraft, filesAccount, forgetFiles, keepUnsent, saveDraft, takeUnsent, unmadeNote, unmadeNotes, unsentFiles, unsentNotes, whileSending } from "../src/components/noteDrafts.ts";
import { makeNote, placePictures, sendFiles } from "../src/components/noteFiles.ts";

const file = (name, type = "application/pdf") => ({ key: name, name, file: { name, type, size: 3, arrayBuffer: async () => new ArrayBuffer(3) } });
const draft = (key, files = []) => ({ key, title: "Plan", projectId: null, labels: [], files });
/** A promise that is settled from outside. */
const later = () => {
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  return { promise, ...settle };
};

test("a note is created, then gets its files in order, and its pictures", async () => {
  const fresh = draft("a", [file("Plan.png", "image/png"), file("Quote.pdf")]);
  const since = filesAccount();
  const id = await makeNote(fresh, since, async () => "n1");
  const calls = [];
  const sent = await sendFiles(fresh.files, since, async (item) => {
    calls.push(item.name);
    return `id-${item.name.length}`;
  });
  assert.equal(id, "n1");
  assert.deepEqual(calls, ["Plan.png", "Quote.pdf"]);
  assert.deepEqual(sent, { attached: 2, unread: 0, embeds: ["![Plan.png](attachment:id-8)"], failures: [] });
  assert.deepEqual(unmadeNotes(), []);
});

test("a note that could not be created waits with its files, until it is", async () => {
  const fresh = draft("b", [file("Quote.pdf")]);
  await assert.rejects(makeNote(fresh, filesAccount(), () => Promise.reject(new Error("offline"))), /offline/);
  assert.deepEqual(unmadeNote("b").files.map((item) => item.name), ["Quote.pdf"]);
  await makeNote(fresh, filesAccount(), async () => "n2");
  assert.equal(unmadeNote("b"), undefined);
});

test("a note being created cannot be discarded", async () => {
  const fresh = draft("c", [file("Quote.pdf")]);
  const server = later();
  const creating = whileSending("c", () => makeNote(fresh, filesAccount(), () => server.promise));
  assert.equal(discardFresh("c"), false);
  server.reject(new Error("offline"));
  await assert.rejects(creating);
  assert.ok(unmadeNote("c"));
  // It failed, so nothing is under way any more.
  assert.equal(discardFresh("c"), true);
  assert.equal(unmadeNote("c"), undefined);
});

test("a file is read only once the one before it is uploaded", async () => {
  const steps = [];
  async function* files() {
    for (const name of ["one", "two"]) {
      steps.push(`read ${name}`);
      yield file(name);
    }
    yield null;
  }
  const sent = await sendFiles(files(), filesAccount(), async (item) => {
    await Promise.resolve();
    steps.push(`sent ${item.name}`);
    return item.name;
  });
  assert.deepEqual(steps, ["read one", "sent one", "read two", "sent two"]);
  assert.equal(sent.attached, 2);
  assert.equal(sent.unread, 1);
});

test("a file that fails does not stop the next one", async () => {
  const sent = await sendFiles([file("one"), file("two")], filesAccount(), async (item) => {
    if (item.name === "one") throw "out of space";
    return "id";
  });
  assert.equal(sent.attached, 1);
  assert.deepEqual(sent.failures.map(({ file: { name }, reason }) => [name, reason]), [["one", "out of space"]]);
});

test("nothing more is sent once the account is another one", async () => {
  const calls = [];
  const sent = await sendFiles([file("one"), file("two")], filesAccount(), async (item) => {
    calls.push(item.name);
    forgetFiles();
    return "id";
  });
  assert.equal(sent, null);
  assert.deepEqual(calls, ["one"]);
});

test("files that were not sent are found by their note, and can be given up", () => {
  keepUnsent("gone", [{ file: file("Quote.pdf"), reason: "offline" }], filesAccount());
  assert.deepEqual(unsentNotes(), ["gone"]);
  takeUnsent("gone");
  assert.deepEqual(unsentNotes(), []);
  assert.deepEqual(unsentFiles("gone"), []);
});

/** A note on the server, and how the page reads and saves it. */
const server = (text, locked = null) => {
  const note = { text, version: 1 };
  const save = async (_id, body, version) => {
    if (version !== String(note.version)) return { applied: false, version: null };
    note.text = body;
    note.version += 1;
    return { applied: true, version: String(note.version) };
  };
  const read = async () => ({ text: note.text, version: locked ? null : String(note.version), locked });
  return { note, read, keep: (id) => (draftOf(id) ? saveDraft(id, save, read) : Promise.resolve(null)) };
};
const PICTURE = "![Plan.png](attachment:p1)";

test("pictures go under the text of a note that is not being written in", async () => {
  const { note, read, keep } = server("First line");
  assert.equal(await placePictures("p1", [PICTURE], { writing: () => null, keep, read }), true);
  assert.ok(note.text.startsWith("First line\n"));
  assert.ok(note.text.includes(PICTURE));
  assert.equal(draftOf("p1"), undefined);
});

test("pictures go to the cursor while the note is being written in", async () => {
  const { read, keep } = server("First line");
  const placed = [];
  const put = await placePictures("p2", [PICTURE], { writing: () => ({ placeLine: (line) => placed.push(line) }), keep, read });
  assert.equal(put, true);
  assert.deepEqual(placed, [PICTURE]);
});

test("text typed while the note was read is kept with the pictures", async () => {
  const { note, read, keep } = server("First line");
  let reads = 0;
  await placePictures("p3", [PICTURE], {
    writing: () => null,
    keep,
    read: async () => {
      const found = await read();
      if ((reads += 1) === 1) editDraft("p3", { text: found.text, version: found.version }, "First line, longer");
      return found;
    },
  });
  assert.equal(reads, 2);
  assert.ok(note.text.startsWith("First line, longer\n"));
  assert.ok(note.text.includes(PICTURE));
});

test("a note that cannot be edited keeps its text", async () => {
  const { note, read, keep } = server("First line", "Too long to edit here.");
  assert.equal(await placePictures("p4", [PICTURE], { writing: () => null, keep, read }), false);
  assert.equal(note.text, "First line");
});
