import assert from "node:assert/strict";
import test from "node:test";
import { favouriteLists, favouriteText, findLists, goesWith, isFavourite, listActions, listToken, marksToMove, pathText, pressFavourite, projectTree, siblingIds } from "../src/components/sidebarModel.ts";
import { chordStep } from "../src/components/shortcuts.ts";

const project = (id, name, parentId = null) => ({ id, name, parentId, color: null });
const suggestions = {
  projects: [project("w", "Work"), project("d", "Design", "w"), project("h", "Home"), project("r", "Release 2.0", "w"), project("o", "Orphan", "gone"), project("d2", "Design", "h")],
  labels: [{ id: "c", name: "call", color: null }, { id: "dw", name: "deep work", color: null }],
};
const views = [{ id: "v", name: "Deep work today", color: "#dc2626", groupBy: "due" }, { id: "v2", name: "Waiting", color: null, groupBy: "project" }];
const shape = (rows) => rows.map((row) => [row.project.id, row.depth, row.count]);

test("draws projects as a tree in the server's order", () => {
  assert.deepEqual(shape(projectTree(suggestions.projects, { w: 1, d: 2, r: 3 }, new Set())),
    [["w", 0, 1], ["d", 1, 2], ["r", 1, 3], ["h", 0, 0], ["d2", 1, 0], ["o", 0, 0]]);
});

test("a folded project counts its sub-projects", () => {
  assert.deepEqual(shape(projectTree(suggestions.projects, { w: 1, d: 2, r: 3 }, new Set(["w", "o"]))),
    [["w", 0, 6], ["h", 0, 0], ["d2", 1, 0], ["o", 0, 0]]);
});

test("finds projects by their path, labels and views by name", () => {
  assert.equal(pathText(suggestions.projects, "r"), "Work › Release 2.0");
  assert.deepEqual(findLists(suggestions, views, "find", "de").map((found) => found.id), ["d", "d2", "dw", "v"]);
  assert.deepEqual(findLists(suggestions, views, "projects", "work").map((found) => found.id), ["w", "d", "r"]);
  assert.deepEqual(findLists(suggestions, views, "labels", "").map((found) => found.id), ["c", "dw"]);
  assert.deepEqual(findLists(suggestions, views, "views", "").map((found) => found.id), ["v", "v2"]);
});

test("files a new line into the open list", () => {
  assert.equal(listToken(suggestions, { kind: "project", id: "w" }), "#Work");
  assert.equal(listToken(suggestions, { kind: "project", id: "d2" }), "#Home/Design");
  assert.equal(listToken(suggestions, { kind: "label", id: "dw" }), "@deep-work");
  assert.equal(listToken(suggestions, { kind: "label", id: "gone" }), undefined);
  // The filter of a view is not a place to file into.
  assert.equal(listToken(suggestions, { kind: "view", id: "v" }), undefined);
});

test("g reaches the lists", () => {
  assert.equal(chordStep(true, { key: "/" }).to, "find");
  assert.equal(chordStep(true, { key: "P" }).to, "projects");
  assert.equal(chordStep(true, { key: "l" }).to, "labels");
  assert.equal(chordStep(true, { key: "V" }).to, "views");
  assert.equal(chordStep(true, { key: "p" }).to, undefined);
});

const label = { kind: "label", id: "c" };
const home = { kind: "project", id: "h" };

test("keeps favourites here, in the order added, while the server does not share its own", () => {
  const first = pressFavourite({ favourites: [] }, null, label);
  const added = pressFavourite(first.choices, null, home);
  assert.deepEqual(added, { on: true, choices: { favourites: ["label:c", "project:h"] }, account: null });
  assert.equal(isFavourite(added.choices, null, home), true);
  assert.deepEqual(pressFavourite(added.choices, null, label), { on: false, choices: { favourites: ["project:h"] }, account: null });
});

test("shows the account's favourites first, each list once, and skips those that are not here", () => {
  const choices = { favourites: ["project:h", "label:c", "view:gone", "nonsense"] };
  const account = ["view:v", "note:n", "label:c", "project:elsewhere", "project:w"];
  assert.deepEqual(favouriteLists(suggestions, views, choices, account).map((item) => item.name), ["Deep work today", "call", "Work", "Home"]);
  assert.deepEqual(favouriteLists(suggestions, views, choices, null).map((item) => item.name), ["Home", "call"]);
});

test("changes the account's favourites once the server shares them", () => {
  const account = ["note:n", "label:c"];
  assert.deepEqual(pressFavourite({ favourites: [] }, account, home), { on: true, choices: { favourites: [] }, account: ["note:n", "label:c", "project:h"] });
  assert.deepEqual(pressFavourite({ favourites: [] }, account, label), { on: false, choices: { favourites: [] }, account: ["note:n"] });
  // A mark that has not moved yet goes with it, or it would come back.
  assert.deepEqual(pressFavourite({ favourites: ["label:c", "project:h"] }, account, label), { on: false, choices: { favourites: ["project:h"] }, account: ["note:n"] });
  assert.deepEqual([favouriteText(false), favouriteText(true)], ["Add to Favourites", "Remove from Favourites"]);
});

test("moves only the marks of lists that are here", () => {
  assert.deepEqual(marksToMove(suggestions, views, { favourites: ["project:elsewhere", "label:c", "view:gone", "view:v"] }), ["label:c", "view:v"]);
});

test("lists a project with the others under its parent, in order", () => {
  assert.deepEqual(siblingIds(suggestions.projects, "d"), [{ id: "d" }, { id: "r" }]);
  assert.deepEqual(siblingIds(suggestions.projects, "h"), [{ id: "w" }, { id: "h" }, { id: "o" }]);
  assert.deepEqual(siblingIds(suggestions.projects, "nobody"), []);
});

test("an open list goes away with itself or a project above it, and with nothing else", () => {
  const projects = [...suggestions.projects, project("deep", "Icons", "d")];
  const open = (id) => ({ kind: "project", id });
  assert.equal(goesWith(projects, open("w"), open("w")), true);
  assert.equal(goesWith(projects, open("d"), open("w")), true);
  assert.equal(goesWith(projects, open("deep"), open("w")), true);
  assert.equal(goesWith(projects, open("w"), open("d")), false);
  assert.equal(goesWith(projects, open("d2"), open("w")), false);
  assert.equal(goesWith(projects, null, open("w")), false);
  assert.equal(goesWith(projects, { kind: "label", id: "c" }, { kind: "label", id: "c" }), true);
  assert.equal(goesWith(projects, { kind: "view", id: "c" }, { kind: "label", id: "c" }), false);
});

test("the menu of a list offers what Buddy can change on it", () => {
  assert.deepEqual(listActions("project"), ["rename", "favourite", "archive", "delete"]);
  assert.deepEqual(listActions("label"), ["rename", "favourite", "delete"]);
  assert.deepEqual(listActions("view"), ["favourite"]);
});
