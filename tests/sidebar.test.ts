import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/main/store";

// The side bar's Pinned and Projects sections, as far as the store goes.

test("a chat or a project can be pinned and unpinned, and nothing else can", () => {
  const store = new Store(":memory:");
  const a = store.newSession("Alpha", false),
    b = store.newSession("", false);
  assert.deepEqual(store.pins(), []);
  store.setPinned(b.id, true);
  store.setPinned(a.project, true);
  store.setPinned(b.id, true);
  assert.deepEqual(
    store.pins(),
    [b.id, "/projects/alpha"],
    "oldest pin first, once",
  );
  assert.throws(
    () => store.setPinned("/rules", true),
    /Only a chat or a project/,
  );
  assert.throws(() => store.setPinned("/projects/none", true), /Only a chat/);
  assert.throws(() => store.setPinned("no-such-chat", true), /Only a chat/);
  store.setPinned(b.id, false);
  assert.deepEqual(store.pins(), ["/projects/alpha"]);
  // A deleted chat does not leave its pin behind.
  store.setPinned(b.id, true);
  store.deleteSession(b.id);
  assert.deepEqual(store.pins(), ["/projects/alpha"]);
  store.close();
});

test("a pinned chat stays in the list when more than fifty newer ones exist", () => {
  const store = new Store(":memory:");
  const old = store.newSession("", false),
    unpinned = store.newSession("", false);
  store.setPinned(old.id, true);
  for (let i = 0; i < 51; i++) store.newSession("", false);
  const ids = store.sessions().map((s) => s.id);
  assert.ok(ids.includes(old.id));
  assert.ok(!ids.includes(unpinned.id));
  assert.equal(ids.length, 51);
  store.close();
});

test("removing a project keeps its chats and archives its notes", () => {
  const store = new Store(":memory:");
  const s = store.newSession("Alpha", false),
    other = store.newSession("Beta", false);
  store.write({
    path: "/projects/alpha/decisions/launch",
    kind: "decision",
    title: "Launch date",
    content: "The fourth.",
    summary: "Launch is on the fourth.",
  });
  store.setPinned("/projects/alpha", true);
  const nodes = store.all().length;
  const to = store.deleteProject("/projects/alpha");
  assert.match(to, /^\/archive\/[^/]+\/alpha$/);
  assert.equal(store.get("/projects/alpha"), undefined);
  assert.equal(store.read(to + "/decisions/launch").content, "The fourth.");
  // One archive bucket was added; nothing was deleted.
  assert.equal(store.all().length, nodes + 1);
  assert.equal(store.session(s.id).project, "");
  assert.equal(store.session(other.id).project, "/projects/beta");
  assert.deepEqual(store.pins(), []);
  assert.throws(() => store.deleteProject("/projects/alpha"), /not a project/);
  assert.throws(() => store.deleteProject("/rules"), /not a project/);
  store.close();
});
