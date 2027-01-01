import assert from "node:assert/strict";
import { test } from "node:test";
import { fittingFiles, imageEmbed, MAX_ATTACHMENT_BYTES, referencedAttachmentIds, resolveEmbeds, titleFromFile, withPictures, failureText } from "../src/components/noteAttachments.ts";

const first = imageEmbed("shot [1].png", "local-a");
const second = imageEmbed("two.png", "local-b");

test("escapes the file name inside the embed", () => {
  assert.equal(first, "![shot \\[1\\].png](attachment:local-a)");
  assert.deepEqual([...referencedAttachmentIds(`${first}\ntext\n${second}`)], ["local-a", "local-b"]);
});

test("points uploaded pictures at server IDs and drops pending ones", () => {
  const body = `intro\n${first}\n${second}\nend ${second}`;
  assert.equal(
    resolveEmbeds(body, new Map([["local-a", "srv1"]])),
    "intro\n![shot \\[1\\].png](attachment:srv1)\nend ",
  );
});

test("leaves other text and existing attachments alone", () => {
  const body = "a\n\n![x](attachment:abc123)\n";
  assert.equal(resolveEmbeds(body, new Map()), body);
});

test("takes only files that fit, in order", () => {
  const file = (name, size) => ({ name, size });
  const files = [file("a", 1), file("empty", 0), file("big", MAX_ATTACHMENT_BYTES + 1), file("b", MAX_ATTACHMENT_BYTES), file("c", 2)];
  assert.deepEqual(fittingFiles(files).map((item) => item.name), ["a", "b", "c"]);
  assert.deepEqual(fittingFiles(files, 2).map((item) => item.name), ["a", "b"]);
  assert.deepEqual(fittingFiles(files, -1), []);
});

test("puts pictures after the last line", () => {
  assert.equal(withPictures("", [first]), `${first}\n`);
  assert.equal(withPictures("Plan\n\n", [first, second]), `Plan\n\n${first}\n\n${second}\n`);
  assert.equal(withPictures("Plan\n", [first]), `Plan\n\n${first}\n`);
  assert.equal(withPictures("Plan  \n\n\n", [first]), `Plan  \n\n\n${first}\n`);
});

test("names a note after its first file", () => {
  assert.equal(titleFromFile("Floor plan.v2.png"), "Floor plan.v2");
  assert.equal(titleFromFile(".bashrc"), ".bashrc");
  assert.equal(titleFromFile("Notes about 1.5 rooms"), "Notes about 1.5 rooms");
  assert.equal(titleFromFile(" "), "Attachment");
});

test("names the files that were not attached once for each reason", () => {
  assert.equal(failureText([{ name: "a.pdf", reason: "No space." }]), "a.pdf was not attached. No space.");
  assert.equal(
    failureText([{ name: "a.pdf", reason: "No space." }, { name: "b.png", reason: "Too large." }, { name: "c.txt", reason: "No space." }, { name: "d.txt", reason: "No space." }]),
    "a.pdf, c.txt and d.txt were not attached. No space. b.png was not attached. Too large.",
  );
});
