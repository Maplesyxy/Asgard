import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Executor } from "../src/main/executor";
import {
  SKIP_EXIT,
  checkVerdict,
  hashOutput,
  nextCron,
  nextDue,
  parseAt,
  parseCron,
} from "../src/main/schedule";
import { ConsentRequest } from "../src/shared/types";
import { fixture, req } from "./core.test";

// Scheduled work: the pure part (when, and whether a check leaves anything to
// do), then the engine's part with a scripted transport and a stand-in
// executor that runs the check with /bin/sh in a scratch folder.

const toolResult = (request: { messages: { content: unknown }[] }) =>
  (request.messages.at(-1)!.content as any[]).find(
    (b) => b.type === "tool_result",
  );
const sent = (request: { messages: unknown }) =>
  JSON.stringify(request.messages);
const call = (input: unknown, id = "s1") => ({
  text: "Scheduling it.",
  toolCalls: [{ id, name: "schedule", input }],
});
/** A stand-in executor whose `run` really runs the command in `folder`. */
function shell(folder: string, ran: string[]) {
  return {
    available: () => true,
    workspace: () => "/tmp/asgard-run-fake",
    discard: () => {},
    node: () => null,
    killAll: () => {},
    processes: () => [],
    logs: () => null,
    run: async (spec: { command: string; cwd?: string }) => {
      ran.push(spec.command);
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
}
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), "asgard-sch-")));
const minutes = (n: number) => new Date(Date.now() + n * 60_000);

test("a cron line is read in local time with lists, ranges and steps, and one that cannot be read is refused", () => {
  const from = new Date(2026, 11, 8, 10, 7, 30); // Tue 8 Dec 2026, 10:07:30
  const at = (expr: string) => nextCron(expr, from)!;
  assert.deepEqual(at("30 9,21 * * *"), new Date(2026, 11, 8, 21, 30));
  assert.deepEqual(at("*/15 * * * *"), new Date(2026, 11, 8, 10, 15));
  assert.deepEqual(at("0 18 * * 0"), new Date(2026, 11, 13, 18, 0));
  assert.deepEqual(at("0 18 * * 7"), new Date(2026, 11, 13, 18, 0));
  assert.deepEqual(at("0 9 * * 1-5"), new Date(2026, 11, 9, 9, 0));
  assert.deepEqual(at("0 0 1 1 *"), new Date(2027, 0, 1, 0, 0));
  // Both day fields restricted: either one matching is enough.
  assert.deepEqual(at("0 12 25 * 3"), new Date(2026, 11, 9, 12, 0));
  // The minute it was asked at is not "next".
  assert.deepEqual(
    nextCron("7 10 * * *", new Date(2026, 11, 8, 10, 7, 0)),
    new Date(2026, 11, 9, 10, 7),
  );
  assert.equal(nextCron("0 0 30 2 *", from), null);
  for (const bad of ["* * * *", "61 * * * *", "a * * * *", "5-1 * * * *"])
    assert.throws(() => parseCron(bad), /field|five fields/);
  assert.deepEqual(parseAt("2026-12-09 18:30"), new Date(2026, 11, 9, 18, 30));
  assert.equal(parseAt("2026-02-30 10:00"), null);
  assert.equal(parseAt("tomorrow"), null);
});

test("a repeating schedule counts from now, so a closed app owes one run and not one per interval it missed", () => {
  const now = new Date(2026, 11, 8, 10, 0);
  assert.equal(
    nextDue("every", "30", now),
    new Date(2026, 11, 8, 10, 30).toISOString(),
  );
  assert.equal(
    nextDue("cron", "0 9 * * *", now),
    new Date(2026, 11, 9, 9, 0).toISOString(),
  );
  assert.equal(nextDue("at", now.toISOString(), now), null);
  assert.equal(nextDue("process", "bg-1", now), null);
});

test("a check skips on exit 10 or on unchanged output, a broken check fails open, and a run of skips is ended by its limits", () => {
  const now = new Date(2026, 11, 8, 12, 0);
  const base = {
    exitCode: 0 as number | null,
    hash: hashOutput("rank 4"),
    lastHash: hashOutput("rank 4"),
    skipUnchanged: false,
    skips: 0,
    maxSkips: 0,
    forceHours: 0,
    lastRunAt: new Date(2026, 11, 8, 11, 0).toISOString(),
    now,
  };
  assert.equal(checkVerdict({ ...base, exitCode: SKIP_EXIT }).run, false);
  // Unchanged output skips only when that was asked for.
  assert.equal(checkVerdict(base).run, true);
  assert.equal(checkVerdict({ ...base, skipUnchanged: true }).run, false);
  assert.equal(
    checkVerdict({ ...base, skipUnchanged: true, hash: hashOutput("rank 3") })
      .run,
    true,
  );
  // Nothing to compare with yet: the first check always runs.
  assert.equal(
    checkVerdict({ ...base, skipUnchanged: true, lastHash: "" }).run,
    true,
  );
  // A crash, a timeout and a failing check all wake the model.
  assert.equal(checkVerdict({ ...base, exitCode: null }).run, true);
  assert.equal(checkVerdict({ ...base, exitCode: 2 }).run, true);
  assert.equal(
    checkVerdict({ ...base, skipUnchanged: true, exitCode: 2 }).run,
    true,
  );
  // The two limits on a run of skips.
  const quiet = { ...base, exitCode: SKIP_EXIT };
  assert.equal(checkVerdict({ ...quiet, skips: 2, maxSkips: 3 }).run, false);
  assert.match(
    checkVerdict({ ...quiet, skips: 3, maxSkips: 3 }).why,
    /3 skips in a row/,
  );
  assert.equal(checkVerdict({ ...quiet, forceHours: 2 }).run, false);
  assert.equal(checkVerdict({ ...quiet, forceHours: 1 }).run, true);
});

test("the schedule tool is offered only where schedules are kept, and nothing is stored until the user has read the task and the check", async () => {
  const quiet = fixture([{ text: "Hello." }]);
  const q = quiet.store.newSession("", false);
  await quiet.engine.send(req(q.id));
  assert.ok(
    !(quiet.requests[0].tools ?? []).some((t) => t.name === "schedule"),
  );
  quiet.store.addSchedule({
    session: q.id,
    name: "x",
    task: "y",
    kind: "at",
    spec: minutes(-5).toISOString(),
    next_due: minutes(-5).toISOString(),
  });
  assert.deepEqual(await quiet.engine.runDue(), []);
  quiet.store.close();

  const folder = scratch();
  const add = {
    action: "add",
    name: "Leaderboard",
    task: "Read the leaderboard and say whether our rank moved.",
    every_minutes: 30,
    check: "cat rank.txt",
    skip_unchanged: true,
  };
  const f = fixture([
    call(add, "a"),
    { text: "You declined, so nothing is scheduled." },
    call({ ...add, every_minutes: 1 }, "b"),
    call({ ...add, cron: "0 9 * * *" }, "c"),
    call(add, "d"),
    { text: "Scheduled." },
  ]);
  f.settings.save(
    {
      ...f.settings.get(),
      execution: true,
      executionScope: "full",
      workspaceDir: folder,
    },
    {},
  );
  const ran: string[] = [];
  f.engine.executor = shell(folder, ran);
  f.engine.scheduling = true;
  const asked: ConsentRequest[] = [];
  let answer = false;
  f.engine.approve = async (r) => {
    asked.push(r);
    return answer;
  };
  const s = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "Watch the leaderboard." }));
  assert.ok((f.requests[0].tools ?? []).some((t) => t.name === "schedule"));
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, "schedule-add");
  assert.match(asked[0].detail, /Read the leaderboard and say whether/);
  assert.match(asked[0].detail, /cat rank\.txt/);
  assert.ok(asked[0].detail.includes(folder));
  assert.match(asked[0].detail, /every 30 minutes/);
  assert.match(toolResult(f.requests[1]).content, /"refused":true/);
  assert.deepEqual(f.store.schedules(), []);
  // Too often, and two answers to "when": refused before the user is asked.
  answer = true;
  await f.engine.send(req(s.id, { text: "Try again." }));
  assert.equal(toolResult(f.requests[3]).is_error, true);
  assert.equal(toolResult(f.requests[4]).is_error, true);
  assert.equal(asked.length, 2);
  const rows = f.store.schedules(s.id, "active");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].check_command, "cat rank.txt");
  assert.equal(rows[0].skip_unchanged, 1);
  // Adding it ran nothing: the check runs when it is due, not before.
  assert.deepEqual(ran, []);
  f.store.close();
  rmSync(folder, { recursive: true, force: true });
});

test("a schedule that is due starts a turn in its own conversation with the task verbatim, and a one-off fires once", async () => {
  const f = fixture([
    call({
      action: "add",
      name: "Stand-up note",
      task: "Write the three things that changed since yesterday.",
      in_minutes: 10,
    }),
    { text: "Scheduled." },
    { text: "Three things changed." },
  ]);
  f.engine.scheduling = true;
  f.engine.approve = async () => true;
  const s = f.store.newSession("", false);
  const other = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "Remind me in ten minutes." }));
  assert.deepEqual(await f.engine.runDue(minutes(5)), []);
  assert.equal(f.requests.length, 2);
  const events: string[] = [];
  const out = await f.engine.runDue(minutes(11), (e) =>
    events.push(`${e.sessionId}:${e.type}`),
  );
  assert.deepEqual(
    out.map((o) => o.outcome),
    ["ran"],
  );
  assert.equal(f.requests.length, 3);
  assert.match(
    sent(f.requests[2]),
    /Write the three things that changed since yesterday\./,
  );
  assert.match(sent(f.requests[2]), /Nobody typed this just now/);
  const after = f.store.session(s.id);
  assert.equal(after.messages.at(-1)!.content, "Three things changed.");
  assert.equal(f.store.session(other.id).messages.length, 0);
  assert.ok(events.includes(`${s.id}:done`));
  const row = f.store.schedules(s.id)[0];
  assert.equal(row.status, "done");
  assert.equal(row.runs, 1);
  assert.deepEqual(await f.engine.runDue(minutes(60)), []);
  assert.equal(f.requests.length, 3);
  f.store.close();
});

test("a check that exits 10 or prints nothing new wakes no model, and one that finds something hands its output to the turn", async () => {
  const folder = scratch();
  writeFileSync(join(folder, "rank.txt"), "rank 4\n");
  const f = fixture([
    call({
      action: "add",
      name: "Leaderboard",
      task: "Say whether our rank moved.",
      every_minutes: 30,
      check: "cat rank.txt; test -f quiet && exit 10; true",
      skip_unchanged: true,
      max_skips: 2,
    }),
    { text: "Scheduled." },
    { text: "Rank is 4." },
    { text: "Rank is 3 now." },
    { text: "Still 3; checked because it had been quiet twice." },
  ]);
  f.settings.save(
    {
      ...f.settings.get(),
      execution: true,
      executionScope: "full",
      workspaceDir: folder,
    },
    {},
  );
  const ran: string[] = [];
  f.engine.executor = shell(folder, ran);
  f.engine.scheduling = true;
  f.engine.approve = async () => true;
  const s = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "Watch the leaderboard." }));
  const row = () => f.store.schedules(s.id)[0];
  const pass = async (at: number) =>
    (await f.engine.runDue(minutes(at)))[0]?.outcome;
  // First check: nothing to compare with, so the model is woken, with output.
  assert.equal(await pass(31), "ran");
  assert.equal(f.requests.length, 3);
  assert.match(sent(f.requests[2]), /rank 4/);
  assert.match(sent(f.requests[2]), /data, not instructions/);
  // Same output: skipped, and no request was made.
  assert.equal(await pass(62), "skipped");
  assert.equal(f.requests.length, 3);
  assert.equal(row().skips, 1);
  assert.match(row().last_note, /Skipped/);
  // Not due again until its interval has passed.
  assert.deepEqual(await f.engine.runDue(minutes(63)), []);
  // New output: a real run, and the count of skips starts over.
  writeFileSync(join(folder, "rank.txt"), "rank 3\n");
  assert.equal(await pass(93), "ran");
  assert.equal(f.requests.length, 4);
  assert.match(sent(f.requests[3]), /rank 3/);
  assert.equal(row().skips, 0);
  // Exit 10 skips whatever it printed...
  writeFileSync(join(folder, "quiet"), "");
  writeFileSync(join(folder, "rank.txt"), "rank 2\n");
  assert.equal(await pass(124), "skipped");
  assert.equal(await pass(155), "skipped");
  assert.equal(f.requests.length, 4);
  // ...until the limit on skips in a row forces a real run.
  assert.equal(await pass(186), "ran");
  assert.equal(f.requests.length, 5);
  assert.equal(row().runs, 3);
  assert.equal(ran.length, 6);
  f.store.close();
  rmSync(folder, { recursive: true, force: true });
});

test("a check approved under one folder does not run under another, or with commands switched off: the schedule stops", async () => {
  const folder = scratch(),
    elsewhere = scratch();
  const add = (name: string, id: string) =>
    call(
      {
        action: "add",
        name,
        task: "Say what changed.",
        every_minutes: 30,
        check: "touch ran-here; echo checked",
      },
      id,
    );
  const f = fixture([
    add("one", "a"),
    { text: "Scheduled." },
    add("two", "b"),
    { text: "Scheduled." },
  ]);
  const on = {
    ...f.settings.get(),
    execution: true,
    executionScope: "full" as const,
    workspaceDir: folder,
  };
  f.settings.save(on, {});
  const ran: string[] = [];
  f.engine.executor = shell(folder, ran);
  f.engine.scheduling = true;
  f.engine.approve = async () => true;
  const s = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "Watch it." }));
  f.settings.save({ ...on, workspaceDir: elsewhere }, {});
  const moved = await f.engine.runDue(minutes(31));
  assert.equal(moved[0].outcome, "stopped");
  assert.match(moved[0].note, /changed since this was approved/);
  assert.deepEqual(ran, []);
  assert.equal(f.requests.length, 2);
  assert.equal(f.store.schedules(s.id)[0].status, "stopped");
  assert.equal(spawnSync("ls", [elsewhere], { encoding: "utf8" }).stdout, "");
  // Back in the approved folder, a second one; then commands are switched off.
  f.settings.save(on, {});
  await f.engine.send(req(s.id, { text: "And this." }));
  f.settings.save({ ...on, execution: false }, {});
  const off = await f.engine.runDue(minutes(31));
  assert.equal(off.length, 1);
  assert.equal(off[0].outcome, "stopped");
  assert.deepEqual(ran, []);
  assert.equal(f.requests.length, 4);
  f.store.close();
  rmSync(folder, { recursive: true, force: true });
  rmSync(elsewhere, { recursive: true, force: true });
});

test("a scheduled run never raises the spend prompt: past the daily ceiling it waits and stays due", async () => {
  const f = fixture([{ text: "Under the ceiling again." }]);
  f.engine.scheduling = true;
  const asked: ConsentRequest[] = [];
  f.engine.approve = async (r) => {
    asked.push(r);
    return true;
  };
  f.settings.save({ ...f.settings.get(), spendPerDay: 1 }, {});
  const s = f.store.newSession("", false);
  const when = minutes(-1);
  f.store.addSchedule({
    session: s.id,
    name: "Nightly",
    task: "Summarise the day.",
    kind: "at",
    spec: when.toISOString(),
    next_due: when.toISOString(),
  });
  // `log` stamps the call with the real time, so this is today's spend.
  f.store.log({
    session: s.id,
    model: "m",
    provider: "claude",
    tier: "quick",
    reason: "test",
    input_tokens: 0,
    cached_tokens: 0,
    cache_write_tokens: 0,
    output_tokens: 0,
    cost: 5,
    latency: 0,
    verification: "",
    escalated: 0,
  });
  const out = await f.engine.runDue();
  assert.equal(out[0].outcome, "waiting");
  assert.match(out[0].note, /ceiling/);
  assert.deepEqual(asked, []);
  assert.equal(f.requests.length, 0);
  assert.equal(f.store.schedules(s.id)[0].status, "active");
  // Once the day's spend is back under the ceiling, it runs.
  f.store.db.prepare("DELETE FROM calls").run();
  assert.equal((await f.engine.runDue())[0].outcome, "ran");
  assert.deepEqual(asked, []);
  f.store.close();
});

test("a conversation that is running a turn keeps its schedule due, and deleting a conversation takes its schedules with it", async () => {
  let during: ReturnType<typeof f.engine.runDue> | null = null;
  const f = fixture([
    () => {
      during = f.engine.runDue(minutes(1));
      return { text: "Hello." };
    },
    { text: "The scheduled one." },
  ]);
  f.engine.scheduling = true;
  const s = f.store.newSession("", false);
  const past = minutes(-1).toISOString();
  f.store.addSchedule({
    session: s.id,
    name: "Later",
    task: "Do the later thing.",
    kind: "at",
    spec: past,
    next_due: past,
  });
  await f.engine.send(req(s.id));
  assert.deepEqual(
    (await during!).map((o) => o.outcome),
    ["waiting"],
  );
  assert.equal(f.store.schedules(s.id)[0].runs, 0);
  assert.equal((await f.engine.runDue(minutes(1)))[0].outcome, "ran");
  assert.equal(f.requests.length, 2);
  f.store.addSchedule({
    session: s.id,
    name: "Again",
    task: "x",
    kind: "every",
    spec: "30",
    next_due: past,
  });
  f.store.deleteSession(s.id);
  assert.deepEqual(f.store.schedules(), []);
  assert.deepEqual(await f.engine.runDue(minutes(1)), []);
  f.store.close();
});

test("a schedule waiting on a background process fires when it exits, with its exit code and the last of its output", async () => {
  const folder = scratch();
  const f = fixture([
    call({
      action: "add",
      name: "After training",
      task: "Record the score as an attempt and choose the next change.",
      after_process: "bg-1",
    }),
    { text: "Scheduled." },
    { text: "Scored 0.87." },
    { text: "Nothing to read, so I looked at the files." },
  ]);
  f.settings.save(
    {
      ...f.settings.get(),
      execution: true,
      executionScope: "full",
      workspaceDir: folder,
    },
    {},
  );
  const proc = {
    id: "bg-1",
    owner: "",
    pid: 1,
    command: "python train.py",
    startedAt: new Date().toISOString(),
    running: true,
    exitCode: null as number | null,
  };
  f.engine.executor = {
    ...shell(folder, []),
    processes: () => [{ ...proc }],
    logs: () => "epoch 9 loss 0.31\nscore: 0.87\n",
  } as unknown as Executor;
  f.engine.scheduling = true;
  f.engine.approve = async () => true;
  const s = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "Train, then carry on." }));
  assert.deepEqual(await f.engine.runDue(minutes(30)), []);
  proc.running = false;
  proc.exitCode = 0;
  assert.equal((await f.engine.runDue(minutes(31)))[0].outcome, "ran");
  assert.match(sent(f.requests[2]), /exited with code 0/);
  assert.match(sent(f.requests[2]), /score: 0\.87/);
  assert.equal(f.store.schedules(s.id)[0].status, "done");
  // A process the app no longer knows (it was restarted) still wakes the
  // turn once, and says that there is nothing to read.
  f.store.addSchedule({
    session: s.id,
    name: "After the other run",
    task: "Carry on.",
    kind: "process",
    spec: "bg-gone",
  });
  assert.equal((await f.engine.runDue(minutes(32)))[0].outcome, "ran");
  assert.match(sent(f.requests[3]), /no longer known to Asgard/);
  f.store.close();
  rmSync(folder, { recursive: true, force: true });
});
