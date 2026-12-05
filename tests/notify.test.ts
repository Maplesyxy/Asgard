import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Checkpoints } from "../src/main/checkpoint";
import { NOTIFY_PER_TURN } from "../src/main/engine";
import { Executor } from "../src/main/executor";
import {
  NotifyEvent,
  NotifySettings,
  Notifier,
  PRIVATE_LINE,
  PRIVATE_TITLE,
  approvalLine,
  serverIssue,
  topicIssue,
} from "../src/main/notify";
import { DEFAULT_SETTINGS } from "../src/shared/types";
import { fixture, req } from "./core.test";

const TOPIC = "asgard-k3v9x2m7q1w8z5c4";
function rig(over: Partial<NotifySettings> = {}, away = true) {
  const shown: { title: string; body: string }[] = [];
  const posted: { url: string; body: any; headers: Record<string, string> }[] =
    [];
  let clock = 1_000_000;
  let answer: { ok: boolean; status: number } | Error = {
    ok: true,
    status: 200,
  };
  const settings: NotifySettings = { ...DEFAULT_SETTINGS, ...over };
  const notifier = new Notifier(() => settings, {
    desktop: (n) => shown.push({ title: n.title, body: n.body }),
    post: async (url, init) => {
      posted.push({ url, body: JSON.parse(init.body), headers: init.headers });
      if (answer instanceof Error) throw answer;
      return answer;
    },
    away: () => away,
    now: () => clock,
  });
  return {
    notifier,
    shown,
    posted,
    settings,
    tick: (ms: number) => (clock += ms),
    setAway: (v: boolean) => (away = v),
    setAnswer: (a: typeof answer) => (answer = a),
  };
}
const done = (over: Partial<NotifyEvent> = {}): NotifyEvent => ({
  kind: "done",
  title: "Tuning the bot",
  body: "The score is up to 0.82.",
  ...over,
});

test("out of the box a notification is shown on this machine and nothing leaves it", async () => {
  const r = rig();
  assert.deepEqual(await r.notifier.send(done()), {
    desktop: "shown",
    phone: "off",
  });
  assert.deepEqual(r.shown, [
    { title: "Tuning the bot", body: "The score is up to 0.82." },
  ]);
  assert.equal(r.posted.length, 0);
});

test("with a topic set, the same line is published to the user's server as one JSON message", async () => {
  const r = rig({ notifyPhone: true, notifyTopic: TOPIC });
  assert.deepEqual(await r.notifier.send(done()), {
    desktop: "shown",
    phone: "sent",
  });
  assert.equal(r.posted.length, 1);
  assert.equal(r.posted[0].url, "https://ntfy.sh/");
  assert.deepEqual(r.posted[0].body, {
    topic: TOPIC,
    title: "Tuning the bot",
    message: "The score is up to 0.82.",
    priority: 3,
    tags: ["asgard", "done"],
  });
  // A prompt holding a turn is the one that is marked urgent.
  r.tick(5000);
  await r.notifier.send({ kind: "approval", title: "Waiting", body: "x" });
  assert.equal(r.posted[1].body.priority, 4);
});

test("a turn that handled private memory sends a fixed line, on the phone and on the desktop, and never its own text", async () => {
  const r = rig({ notifyPhone: true, notifyTopic: TOPIC });
  await r.notifier.send(
    done({ title: "My diagnosis", body: "The scan shows...", private: true }),
  );
  assert.deepEqual(r.shown, [{ title: PRIVATE_TITLE, body: PRIVATE_LINE }]);
  const sent = JSON.stringify(r.posted[0].body);
  assert.doesNotMatch(sent, /diagnosis|scan/);
  assert.equal(r.posted[0].body.message, PRIVATE_LINE);
});

test("the phone is not tried without a long random topic or with a server that is not encrypted", async () => {
  assert.match(topicIssue("")!, /No topic/);
  assert.match(topicIssue("annabelle")!, /16 to 64/);
  assert.match(topicIssue("has spaces in it!!!!")!, /16 to 64/);
  assert.equal(topicIssue(TOPIC), null);
  assert.equal(serverIssue("https://ntfy.sh"), null);
  assert.equal(serverIssue("http://localhost:8080"), null);
  assert.match(serverIssue("http://ntfy.sh")!, /must be https/);
  assert.match(serverIssue("https://user:pw@ntfy.sh")!, /plain address/);
  assert.match(serverIssue("not a url")!, /not a URL/);
  const short = rig({ notifyPhone: true, notifyTopic: "mine" });
  assert.match((await short.notifier.send(done())).phone, /^not set up/);
  assert.equal(short.posted.length, 0);
  const plain = rig({
    notifyPhone: true,
    notifyTopic: TOPIC,
    notifyServer: "http://example.com",
  });
  assert.match((await plain.notifier.send(done())).phone, /must be https/);
  assert.equal(plain.posted.length, 0);
});

test("a kind that is switched off is not sent, and nothing is sent to someone looking at the window", async () => {
  const off = rig({ notifyDone: false });
  assert.deepEqual(await off.notifier.send(done()), {
    desktop: "off",
    phone: "off",
  });
  const here = rig({ notifyPhone: true, notifyTopic: TOPIC }, false);
  assert.deepEqual(await here.notifier.send(done()), {
    desktop: "here",
    phone: "here",
  });
  assert.equal(here.shown.length + here.posted.length, 0);
  // What was asked for by name, and the test button, go through anyway.
  assert.equal(
    (await here.notifier.send(done({ kind: "asked" }))).phone,
    "sent",
  );
  assert.equal(
    (await here.notifier.send(done({ kind: "test" }))).phone,
    "sent",
  );
  // With the away rule off, being at the window does not stop it.
  const always = rig({ notifyAway: false }, false);
  assert.equal((await always.notifier.send(done())).desktop, "shown");
});

test("notifications are limited: not two of a kind at once, and not a stream", async () => {
  const r = rig();
  assert.equal((await r.notifier.send(done())).desktop, "shown");
  assert.equal((await r.notifier.send(done())).desktop, "limited");
  r.tick(3100);
  assert.equal((await r.notifier.send(done())).desktop, "shown");
  // Ten in a minute, whatever the kinds.
  const flood = rig();
  const kinds = ["done", "best", "asked", "approval"] as const;
  let through = 0;
  for (let i = 0; i < 40; i++) {
    flood.tick(1000);
    if (
      (await flood.notifier.send(done({ kind: kinds[i % 4] }))).desktop ===
      "shown"
    )
      through++;
  }
  assert.equal(through, 10);
  flood.tick(61000);
  assert.equal((await flood.notifier.send(done())).desktop, "shown");
});

test("a notification that cannot be delivered says so and never throws, and long text is cut", async () => {
  const r = rig({ notifyPhone: true, notifyTopic: TOPIC });
  r.setAnswer(new Error("ENOTFOUND"));
  assert.equal(
    (await r.notifier.send(done())).phone,
    "failed: the server could not be reached",
  );
  r.tick(5000);
  r.setAnswer({ ok: false, status: 429 });
  assert.equal(
    (await r.notifier.send(done())).phone,
    "failed: the server answered 429",
  );
  r.tick(5000);
  r.setAnswer({ ok: true, status: 200 });
  await r.notifier.send(
    done({ title: "t".repeat(300), body: "b ".repeat(400) }),
  );
  assert.ok(r.posted[2].body.title.length <= 80);
  assert.ok(r.posted[2].body.message.length <= 200);
  // With no desktop to show it on (headless), that half says so.
  const none = new Notifier(() => ({ ...DEFAULT_SETTINGS }), {
    post: async () => ({ ok: true, status: 200 }),
    away: () => true,
  });
  assert.equal((await none.send(done())).desktop, "unavailable");
});

test("a prompt is announced by its kind and carries nothing of what it asks about", () => {
  for (const kind of [
    "run-command",
    "run-after-web",
    "restore-checkpoint",
    "web-private",
    "improve-run",
    "spend",
  ])
    assert.match(approvalLine(kind), /waiting for your yes or no\.$/);
});

// ---- the engine's side -------------------------------------------------------
test("a finished reply notifies once with its first line, and a sealed reply is marked private", async () => {
  const f = fixture([
    { text: "## Result\n\nThe limit is 5 requests a second.\nMore detail." },
  ]);
  const events: NotifyEvent[] = [];
  f.engine.onNotify = (e) => events.push(e);
  const s = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "What is the rate limit?" }));
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "done");
  assert.equal(events[0].title, "What is the rate limit?");
  assert.equal(events[0].body, "Result");
  assert.equal(events[0].private, false);
  // A chat locked to Claude is private whatever it says.
  const g = fixture([{ text: "Private answer." }]);
  const seen: NotifyEvent[] = [];
  g.engine.onNotify = (e) => seen.push(e);
  const mine = g.store.newSession("", true);
  await g.engine.send(req(mine.id, { text: "About my health" }));
  assert.equal(seen[0].private, true);
  f.store.close();
  g.store.close();
});

test("the notify tool is offered only where something is listening, sends what it was given, and stops at three a turn", async () => {
  const call = (id: string) => ({
    text: "Telling the user.",
    toolCalls: [{ id, name: "notify", input: { message: "Score passed 0.9" } }],
  });
  const quiet = fixture([{ text: "Hello." }]);
  const q = quiet.store.newSession("", false);
  await quiet.engine.send(req(q.id, { text: "Hello" }));
  assert.ok(!(quiet.requests[0].tools ?? []).some((t) => t.name === "notify"));
  const f = fixture([
    call("n1"),
    call("n2"),
    call("n3"),
    call("n4"),
    { text: "Told you three times." },
  ]);
  const events: NotifyEvent[] = [];
  f.engine.onNotify = (e) => events.push(e);
  const s = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "Ping me when the score passes 0.9" }));
  assert.ok((f.requests[0].tools ?? []).some((t) => t.name === "notify"));
  const asked = events.filter((e) => e.kind === "asked");
  assert.equal(asked.length, NOTIFY_PER_TURN);
  assert.equal(asked[0].body, "Score passed 0.9");
  const fourth = (f.requests[4].messages.at(-1)!.content as any[]).find(
    (b) => b.type === "tool_result",
  );
  assert.equal(fourth.is_error, true);
  assert.match(fourth.content, /which is the limit/);
  // The model is not told it arrived, because nobody knows that yet.
  const first = (f.requests[1].messages.at(-1)!.content as any[]).find(
    (b) => b.type === "tool_result",
  );
  assert.match(first.content, /Delivery is not confirmed/);
  quiet.store.close();
  f.store.close();
});

test("a scored attempt that sets a new best notifies with the score, and one that does not stays quiet", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "asgard-notify-")));
  const folder = join(home, "bot");
  mkdirSync(folder);
  writeFileSync(join(folder, "score.sh"), 'echo "score: $(cat value)"\n');
  writeFileSync(join(folder, "value"), "10\n");
  const step = (id: string, name: string, input: unknown) => ({
    text: "Next step.",
    toolCalls: [{ id, name, input }],
  });
  const f = fixture([
    step("o", "objective", {
      spec: "Score of the bot",
      command: "sh score.sh",
      direction: "max",
    }),
    step("b1", "attempt", {
      action: "begin",
      hypothesis: "raise the value to 12",
    }),
    step("r1", "run", { command: "echo 12 > value", purpose: "change it" }),
    step("s1", "attempt", { action: "score" }),
    step("b2", "attempt", {
      action: "begin",
      hypothesis: "lower the value to 5",
    }),
    step("r2", "run", { command: "echo 5 > value", purpose: "change it" }),
    step("s2", "attempt", { action: "score" }),
    { text: "Two attempts recorded." },
  ]);
  f.settings.save(
    {
      ...f.settings.get(),
      execution: true,
      executionScope: "home",
      workspaceDir: folder,
    },
    {},
  );
  f.engine.executor = {
    available: () => true,
    workspace: () => "/tmp/asgard-run-fake",
    discard: () => {},
    node: () => null,
    killAll: () => {},
    run: async (spec: { command: string; cwd?: string }) => {
      const r = spawnSync("/bin/sh", ["-c", spec.command], {
        cwd: spec.cwd ?? folder,
        encoding: "utf8",
      });
      return {
        exitCode: r.status,
        stdout: r.stdout,
        stderr: r.stderr,
        timedOut: false,
        truncated: false,
        durationMs: 1,
        workspace: "/tmp/asgard-run-fake",
        backend: "sandbox-exec" as const,
      };
    },
  } as unknown as Executor;
  f.engine.checkpoints = new Checkpoints(join(home, ".store"), home);
  f.engine.approve = async () => "always";
  const events: NotifyEvent[] = [];
  f.engine.onNotify = (e) => events.push(e);
  const s = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "Push the score up." }));
  const best = events.filter((e) => e.kind === "best");
  assert.equal(best.length, 1);
  assert.equal(best[0].body, "New best: 12 on attempt #1, up from 10");
  f.store.close();
  rmSync(home, { recursive: true, force: true });
});
