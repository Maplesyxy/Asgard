import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/main/store";

test("a conversation with messages can be moved to another project, or to none, and nothing else moves", () => {
  const store = new Store(":memory:");
  const s = store.newSession("Alpha", false);
  assert.equal(s.project, "/projects/alpha");
  s.messages = [
    { role: "user", content: "decide the launch date", at: "t" },
    { role: "assistant", content: "the fourth", at: "t" },
  ];
  s.title = "Launch";
  store.saveSession(s);
  // Something the conversation wrote into its project at the time.
  store.write({
    path: "/projects/alpha/decisions/launch",
    kind: "decision",
    title: "Launch date",
    content: "The fourth.",
    summary: "Launch is on the fourth.",
  });
  const nodes = store.all().length;
  // To a project that does not exist yet, by name: it is created.
  const moved = store.setProject(s.id, "Beta Release");
  assert.equal(moved.project, "/projects/beta-release");
  assert.equal(store.get("/projects/beta-release/plan")?.kind, "plan");
  // The conversation is the same conversation.
  assert.equal(moved.id, s.id);
  assert.equal(moved.title, "Launch");
  assert.equal(moved.messages.length, 2);
  assert.ok(store.get("/sessions/" + s.date + "/" + s.id + "/raw"));
  // What it wrote stays where it was true.
  assert.equal(
    store.get("/projects/alpha/decisions/launch")?.content,
    "The fourth.",
  );
  // By path, as the picker hands a project back: not slugified a second time.
  assert.equal(
    store.setProject(s.id, "/projects/alpha").project,
    "/projects/alpha",
  );
  // To none.
  assert.equal(store.setProject(s.id, "  ").project, "");
  assert.equal(store.session(s.id).project, "");
  // Only the new project's folders were added along the way.
  assert.equal(
    store.all().length,
    nodes +
      store.all().filter((n) => n.path.startsWith("/projects/beta-release"))
        .length,
  );
  // A name with nothing usable in it is refused, and so is an unknown chat.
  assert.throws(() => store.setProject(s.id, "!!!"), /not a project name/);
  assert.throws(() => store.setProject("nope", "Alpha"), /Session not found/);
  assert.equal(
    store.session(s.id).project,
    "",
    "a refused move changed nothing",
  );
  store.close();
});
