import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/main/store";

const fact = (content: string, summary: string) => ({
  path: "/knowledge/boiler",
  kind: "fact" as const,
  title: "Boiler",
  content,
  summary,
});
test("a body that changes under an unchanged summary marks the summary stale, and a new summary clears it", () => {
  const store = new Store(":memory:");
  const first = store.write(
    fact("Service is due in March.", "When the boiler is serviced."),
  );
  assert.equal(first.summary_stale, 0, "a new node is not stale");
  // The same write again changes nothing.
  assert.equal(
    store.write(
      fact("Service is due in March.", "When the boiler is serviced."),
    ).summary_stale,
    0,
  );
  // The body moves on and the summary is passed back as it was: this is the
  // case that used to be invisible.
  const drifted = store.write(
    fact(
      "The boiler was replaced; no service until 2028.",
      "When the boiler is serviced.",
    ),
  );
  assert.equal(drifted.summary_stale, 1);
  // It stays marked through a write that changes neither.
  assert.equal(
    store.write(
      fact(
        "The boiler was replaced; no service until 2028.",
        "When the boiler is serviced.",
      ),
    ).summary_stale,
    1,
  );
  // Summaries carry the flag, which is what retrieval hands out.
  assert.equal(
    store.summaries().find((n) => n.path === "/knowledge/boiler")!
      .summary_stale,
    1,
  );
  assert.equal(store.search("boiler")[0].summary_stale, 1);
  // A write that brings a new summary clears it, whether or not the body moved.
  assert.equal(
    store.write(
      fact(
        "The boiler was replaced; no service until 2028.",
        "The boiler is new; next service 2028.",
      ),
    ).summary_stale,
    0,
  );
  store.close();
});
test("kinds whose summary is a label, not a digest, are never marked", () => {
  const store = new Store(":memory:");
  // A transcript's summary is a fixed line and its body changes every turn.
  const s = store.newSession("", false);
  s.messages = [{ role: "user", content: "one", at: "t" }];
  store.saveSession(s);
  s.messages.push({ role: "assistant", content: "two", at: "t" });
  store.saveSession(s);
  const base = "/sessions/" + s.date + "/" + s.id;
  assert.equal(store.get(base + "/raw")!.summary_stale, 0);
  assert.equal(store.get(base)!.summary_stale, 0);
  // A skill's summary is the description its author wrote.
  store.ensureFolder("/skills");
  const skill = (content: string) =>
    store.write({
      path: "/skills/review",
      kind: "skill",
      title: "Review",
      content,
      summary: "How I review the week.",
    });
  skill("step one");
  assert.equal(skill("step one, then step two").summary_stale, 0);
  // Emptying a node does not leave a stale claim behind.
  store.write({
    path: "/knowledge/x",
    kind: "fact",
    title: "X",
    content: "body",
    summary: "about x",
  });
  assert.equal(
    store.write({
      path: "/knowledge/x",
      kind: "fact",
      title: "X",
      content: "",
      summary: "about x",
    }).summary_stale,
    0,
  );
  store.close();
});
