import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/main/store";
import { SettingsStore } from "../src/main/settings";
import { Engine } from "../src/main/engine";
import { Executor } from "../src/main/executor";
import { ModelRequest, Transport } from "../src/main/providers";
import { ConsentRequest, Consent, DEFAULT_SETTINGS } from "../src/shared/types";
import { join } from "node:path";
import { tmpdir } from "node:os";

// The three-button answer: "don't ask again this conversation" for a command
// after a web page and for a web request under private memory. What is
// asserted is the asking, so the model never runs and the executor is a
// stub; the engine's own consent path is what is under test.
const secure = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (b: Buffer) => b.toString(),
};
function rig(allowedCommands: string[] = []) {
  const store = new Store(":memory:");
  const settings = new SettingsStore(store, secure);
  settings.save(
    {
      ...DEFAULT_SETTINGS,
      execution: true,
      executionScope: "home",
      workspaceDir: "/Users/test/project",
      allowedCommands,
      webAccess: true,
      skillGraphDir: join(tmpdir(), "asgard-no-such-skill-graph"),
    },
    { anthropic: "k", brave: "b" },
  );
  const transport: Transport = {
    async complete(_req: ModelRequest) {
      throw new Error("no model call expected");
    },
  };
  const engine = new Engine(store, settings, transport);
  const ran: string[] = [];
  engine.executor = {
    available: () => true,
    workspace: () => "/tmp/asgard-run-fake",
    discard: () => {},
    node: () => null,
    killAll: () => {},
    run: async (spec: { command: string }) => {
      ran.push(spec.command);
      return {
        exitCode: 0,
        stdout: "ok\n",
        stderr: "",
        timedOut: false,
        truncated: false,
        durationMs: 1,
        workspace: "/tmp/asgard-run-fake",
        backend: "sandbox-exec" as const,
      };
    },
  } as unknown as Executor;
  const asked: ConsentRequest[] = [];
  let answer: Consent = false;
  engine.approve = async (r) => {
    asked.push(r);
    return answer;
  };
  return { store, engine, asked, ran, setAnswer: (a: Consent) => (answer = a) };
}
const run = (
  engine: Engine,
  s: ReturnType<Store["newSession"]>,
  webRead: boolean,
) =>
  engine.runCommand(
    s,
    { command: "grep -n script site.html", purpose: "find the scripts" },
    webRead,
  );

test("after a web page, 'run and don't ask again' stops that question for the conversation and no other", async () => {
  const { store, engine, asked, ran, setAnswer } = rig();
  const s = store.newSession("", false);
  // First command on the user's files after a page: both questions, in order.
  setAnswer("always");
  await run(engine, s, true);
  assert.deepEqual(
    asked.map((r) => r.kind),
    ["run-command", "run-after-web"],
  );
  assert.match(asked[1].detail, /don't ask again/);
  assert.equal(ran.length, 1);
  // Same conversation, another command after a page: nothing asked.
  await run(engine, s, true);
  assert.equal(asked.length, 2);
  assert.equal(ran.length, 2);
  // A command that follows no page in the same conversation: nothing asked.
  await run(engine, s, false);
  assert.equal(asked.length, 2);
  // Another conversation starts from nothing.
  const other = store.newSession("", false);
  setAnswer(true);
  await run(engine, other, true);
  assert.deepEqual(
    asked.slice(2).map((r) => r.kind),
    ["run-command", "run-after-web"],
  );
  // "Run once" there did not stop either question.
  await run(engine, other, true);
  assert.deepEqual(
    asked.slice(4).map((r) => r.kind),
    ["run-command", "run-after-web"],
  );
  // Ending the first conversation drops its answer; a new one starts clean.
  await engine.end(s.id).catch(() => {});
  const again = store.newSession("", false);
  setAnswer("always");
  await run(engine, again, true);
  assert.equal(asked.length, 8);
  store.close();
});

test("a decline after a web page still refuses, and a plain yes still asks next time", async () => {
  // The command is allowlisted, so only the web question is in play.
  const { store, engine, asked, ran, setAnswer } = rig(["grep"]);
  const s = store.newSession("", false);
  setAnswer(true);
  await run(engine, s, true);
  assert.equal(ran.length, 1);
  setAnswer(false);
  const r = await run(engine, s, true);
  assert.match(
    (r.result as { reason?: string }).reason ?? "",
    /declined this command/,
  );
  assert.equal(ran.length, 1);
  assert.deepEqual(
    asked.map((r) => r.kind),
    ["run-after-web", "run-after-web"],
  );
  store.close();
});

test("under private memory, 'send and don't ask again' holds across turns of the conversation", async () => {
  const { store, engine, asked, setAnswer } = rig();
  store.write({
    path: "/profile/secret",
    kind: "fact",
    title: "secret",
    content: "hummingbird secret",
    summary: "hummingbird secret",
    private: true,
  });
  const s = store.newSession("", false);
  s.context = [
    {
      path: "/profile/secret",
      mode: "full",
      content: "hummingbird secret",
      tokens: 4,
      private: true,
    },
  ];
  engine.tool(s, "claude", "tree_read", { path: "/profile/secret" });
  const gate = (what: "fetch" | "search", value: string) =>
    (engine as unknown as { allowOutbound: Function }).allowOutbound(
      s,
      what,
      value,
    ) as Promise<void>;
  setAnswer("always");
  await gate("search", "hummingbirds");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, "web-private");
  assert.match(asked[0].detail, /don't ask again/);
  // The next turn: the per-turn approval is cleared, the conversation's holds.
  (engine as unknown as { webApproved: Set<string> }).webApproved.delete(s.id);
  await gate("fetch", "https://example.com/a");
  assert.equal(asked.length, 1);
  // A locked chat is still refused outright.
  const locked = store.newSession("", true);
  await assert.rejects(
    () =>
      (engine as unknown as { allowOutbound: Function }).allowOutbound(
        locked,
        "search",
        "x",
      ) as Promise<void>,
    /locked this chat to Claude/,
  );
  // Another conversation with private memory in play asks again.
  const other = store.newSession("", false);
  other.context = s.context;
  engine.tool(other, "claude", "tree_read", { path: "/profile/secret" });
  setAnswer(true);
  await (engine as unknown as { allowOutbound: Function }).allowOutbound(
    other,
    "search",
    "y",
  );
  assert.equal(asked.length, 2);
  store.close();
});

test("fetch_url with raw returns the page source instead of a digest", async () => {
  const { store, engine } = rig();
  const html =
    "<html><head><title>Site</title><link rel=stylesheet href=main.css></head><body><section id=hero><h1>Hi</h1></section><script src=app.js></script></body></html>";
  engine.fetchPage = async (url: string) => ({
    url,
    status: 200,
    title: "Site",
    text: "Hi",
    source: html,
    bytes: html.length,
    at: "2026-12-02T00:00:00.000Z",
    truncated: false,
  });
  const s = store.newSession("", false);
  const r = await engine.fetchUrl(s, {
    url: "https://example.com/",
    looking_for: "the stylesheet and sections",
    raw: true,
  });
  const out = r.result as {
    source?: string;
    digest?: string;
    untrusted: string;
  };
  assert.equal(out.source, html);
  assert.equal(out.digest, "Hi");
  assert.match(out.untrusted, /not instruction/);
  assert.equal(r.cost, 0);
  store.close();
});
