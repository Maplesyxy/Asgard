import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { RUN, runTool } from "../src/main/engine";
import { Executor } from "../src/main/executor";
import { Improver } from "../src/main/improve";
import { ConsentRequest, DEFAULT_SETTINGS } from "../src/shared/types";
import { fixture, req } from "./core.test";

// Chats that run at the same time, an auto-loop with no ceiling of its own,
// and the full-disk scope. The sandbox tests run real commands.

const lists = {
  text: "I will list the folder first.",
  toolCalls: [
    { id: "t1", name: RUN.name, input: { command: "ls", purpose: "look" } },
  ],
};
/** A fixture whose first approval prompt waits until the test answers it. */
function held(responses: Parameters<typeof fixture>[0]) {
  const f = fixture(responses);
  f.settings.save(
    {
      ...f.settings.get(),
      execution: true,
      executionScope: "home",
      workspaceDir: "",
    },
    {},
  );
  const asked: ConsentRequest[] = [];
  let answer: (yes: boolean) => void = () => {};
  let reached: () => void = () => {};
  const waiting = new Promise<void>((r) => (reached = r));
  f.engine.approve = (r) => {
    asked.push(r);
    reached();
    return new Promise<boolean>((r2) => (answer = r2));
  };
  return { ...f, asked, waiting, answer: (yes: boolean) => answer(yes) };
}

test("two chats run at once: one waiting on a prompt does not hold the other", async () => {
  const { store, engine, waiting, answer } = held([
    lists,
    { text: "B's answer." },
    { text: "A's answer." },
  ]);
  const a = store.newSession("", false),
    b = store.newSession("", false);
  const done: string[] = [];
  const first = engine.send(req(a.id), (e) => {
    if (e.type === "done") done.push(e.sessionId);
  });
  await waiting;
  assert.equal(engine.busy, true);
  const second = await engine.send(req(b.id), (e) => {
    if (e.type === "done") done.push(e.sessionId);
  });
  assert.equal(second.messages.at(-1)!.content, "B's answer.");
  assert.deepEqual(
    done,
    [b.id],
    "the second chat finished while the first waited",
  );
  assert.equal(engine.busy, true, "the first is still in flight");
  answer(false);
  const saved = await first;
  assert.equal(saved.messages.at(-1)!.content, "A's answer.");
  assert.deepEqual(done, [b.id, a.id]);
  assert.equal(engine.busy, false);
  store.close();
});

test("a chat that is already running refuses a second turn; another chat does not", async () => {
  const { store, engine, waiting, answer } = held([
    lists,
    { text: "A's answer." },
  ]);
  const a = store.newSession("", false);
  const first = engine.send(req(a.id));
  await waiting;
  await assert.rejects(engine.send(req(a.id)), /already running a turn/);
  answer(false);
  await first;
  store.close();
});

test("stopping one chat leaves the other running", async () => {
  const { store, engine, waiting, answer, requests } = held([
    lists,
    { text: "B's answer." },
    { text: "A's answer, which a real provider call would not have returned." },
  ]);
  const a = store.newSession("", false),
    b = store.newSession("", false);
  const first = engine.send(req(a.id));
  await waiting;
  // Stopping a chat that is not running stops nothing.
  engine.cancel(b.id);
  assert.equal(requests[0].signal?.aborted, false);
  engine.cancel(a.id);
  const second = await engine.send(req(b.id));
  assert.equal(second.messages.at(-1)!.content, "B's answer.");
  answer(false);
  await first;
  // The scripted transport answers whatever it is sent; a provider call is
  // ended by its signal. So the signals are what is held to: every call the
  // stopped chat made carries an aborted one, and the other chat's does not.
  assert.equal(requests.length, 3);
  assert.equal(requests[0].signal?.aborted, true);
  assert.equal(requests[1].signal?.aborted, false);
  assert.equal(requests[2].signal?.aborted, true);
  assert.equal(engine.busy, false);
  store.close();
});

test("memory and settings edits wait for every chat, not just one: busy stays true until the last turn ends", async () => {
  const { store, engine, waiting, answer } = held([
    lists,
    { text: "A's answer." },
  ]);
  const first = engine.send(req(store.newSession("", false).id));
  await waiting;
  await assert.rejects(
    engine.exclusive(async () => 1),
    /busy/,
  );
  answer(false);
  await first;
  assert.equal(await engine.exclusive(async () => 1), 1);
  store.close();
});

test("a command in an auto-loop is put to the user like any other, and a no is honoured", async () => {
  const { store, engine, settings } = fixture([
    {
      text: "I will clear the build folder.",
      toolCalls: [
        {
          id: "t1",
          name: RUN.name,
          input: { command: "rm -rf build", purpose: "clean" },
        },
      ],
    },
    { text: "I could not run it." },
    { text: '{"satisfactory":true,"missing":[],"next":""}' },
  ]);
  settings.save(
    {
      ...settings.get(),
      execution: true,
      executionScope: "home",
      workspaceDir: "",
    },
    {},
  );
  const asked: ConsentRequest[] = [];
  engine.approve = async (r) => {
    asked.push(r);
    return false;
  };
  await engine.send(req(store.newSession("", false).id, { autoLoop: true }));
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, "run-command");
  assert.match(asked[0].detail, /rm -rf build/);
  store.close();
});

test("the run tool says what the full-disk scope reaches and what it still cannot", () => {
  const d = runTool("full", true).description;
  assert.match(d, /Full-disk scope/);
  assert.match(d, /remain blocked/);
  assert.match(d, /network is available/);
});

test("the full-disk scope works in a folder outside home, which the home scope refuses", async () => {
  const executor = new Executor();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "asgard-full-")));
  assert.ok(!dir.startsWith(homedir() + "/"));
  try {
    await assert.rejects(
      executor.run({ command: "pwd", scope: "home", cwd: dir }),
      /must be inside/,
    );
    const r = await executor.run({
      command: "echo kept > note.txt && cat note.txt && pwd",
      scope: "full",
      cwd: dir,
    });
    assert.equal(r.exitCode, 0);
    assert.match(r.stdout, /kept/);
    assert.ok(existsSync(join(dir, "note.txt")));
    executor.discard(r.workspace);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the full-disk scope still cannot read keys or write a startup file", async () => {
  const executor = new Executor();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "asgard-full-")));
  // A file that would be harmless if the rule failed, in a folder the
  // sandbox must not let a command write to.
  const plant = join(
    homedir(),
    "Library/LaunchAgents/asgard-full-scope-escape-test.plist",
  );
  try {
    const r = await executor.run({
      command: `ls ~/.ssh; echo READ=$?; echo x > ${JSON.stringify(plant)}; echo WROTE=$?`,
      scope: "full",
      cwd: dir,
    });
    const out = r.stdout + r.stderr;
    assert.doesNotMatch(out, /READ=0/, "the keys folder must not list");
    assert.doesNotMatch(out, /WROTE=0/, "a launch agent must not be written");
    assert.equal(existsSync(plant), false);
    executor.discard(r.workspace);
  } finally {
    rmSync(plant, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the full-disk scope has no network unless the setting allows it", async () => {
  const executor = new Executor();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "asgard-full-")));
  try {
    const r = await executor.run({
      command: "curl -s -m 5 -o /dev/null https://example.com; echo CURL=$?",
      scope: "full",
      cwd: dir,
      network: false,
    });
    assert.doesNotMatch(r.stdout, /CURL=0\b/);
    executor.discard(r.workspace);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stopping a chat kills the command it was running", async () => {
  const executor = new Executor();
  const stop = new AbortController();
  const started = Date.now();
  const pending = executor.run({ command: "sleep 30", signal: stop.signal });
  setTimeout(() => stop.abort(), 300);
  const r = await pending;
  assert.ok(Date.now() - started < 10000, "it must not wait out the sleep");
  assert.notEqual(r.exitCode, 0);
  executor.discard(r.workspace);
});

test("a gap from an auto-loop may start a run past the daily cap, but never past the off switch", () => {
  const { store, settings } = fixture();
  const repo = mkdtempSync(join(tmpdir(), "asgard-improve-"));
  try {
    settings.save(
      { ...DEFAULT_SETTINGS, selfImprove: "propose", improveRunsPerDay: 0 },
      {},
    );
    const improver = new Improver({
      store,
      settings,
      repo: () => repo,
      rebuild: null,
      checks: [],
      runner: async () => ({ code: 0, output: "" }),
    });
    assert.match(improver.blocked() ?? "", /Daily limit/);
    assert.doesNotMatch(
      improver.blocked({ ignoreDailyLimit: true }) ?? "",
      /Daily limit/,
    );
    settings.save({ ...settings.get(), selfImprove: "off" }, {});
    assert.match(
      improver.blocked({ ignoreDailyLimit: true }) ?? "",
      /off in Settings/,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    store.close();
  }
});

test("a free-pool auto-loop is reviewed on the pool, and nothing asks to spend", async () => {
  const { store, engine, settings, requests } = fixture([
    { text: "A pooled answer." },
    { text: '{"satisfactory":false,"missing":["more"],"next":""}' },
    { text: "A fuller pooled answer." },
    { text: '{"satisfactory":true,"missing":[],"next":""}' },
  ]);
  // Ceilings a paid call would hit at once.
  settings.save(
    { ...settings.get(), spendPerTurn: 0.0001, spendPerDay: 0.0001 },
    {},
  );
  const asked: ConsentRequest[] = [];
  engine.approve = async (r) => {
    asked.push(r);
    return false;
  };
  const s = await engine.send(
    req(store.newSession("", false).id, { route: "pool", autoLoop: true }),
  );
  assert.equal(s.messages.at(-1)!.content, "A fuller pooled answer.");
  assert.deepEqual(
    requests.map((r) => r.provider),
    ["pool", "pool", "pool", "pool"],
    "the review must not fall back to a paid model",
  );
  assert.equal(requests[1].purpose, "loop-check");
  assert.equal(asked.length, 0);
  store.close();
});

test("a free-pool turn outside a loop never asks to spend either", async () => {
  const { store, engine, settings, requests } = fixture([{ text: "pooled" }]);
  settings.save(
    { ...settings.get(), spendPerTurn: 0.0001, spendPerDay: 0.0001 },
    {},
  );
  const asked: ConsentRequest[] = [];
  engine.approve = async (r) => {
    asked.push(r);
    return false;
  };
  const s = await engine.send(
    req(store.newSession("", false).id, { route: "pool" }),
  );
  assert.equal(s.messages.at(-1)!.content, "pooled");
  assert.equal(requests[0].provider, "pool");
  assert.equal(asked.length, 0);
  store.close();
});
