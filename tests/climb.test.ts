import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Checkpoints } from "../src/main/checkpoint";
import { REVIEW_TOKENS, STEP_BACK } from "../src/main/engine";
import { Executor } from "../src/main/executor";
import { ModelReply, ModelRequest } from "../src/main/providers";
import { Consent, ConsentRequest } from "../src/shared/types";
import { fixture, req } from "./core.test";

// Scored work end to end: a scripted model, a real folder, real commands and
// real checkpoints. The sandbox is not under test here (executor tests hold
// it), so commands run in a plain shell in a scratch folder.
type Step = Partial<ModelReply> | ((r: ModelRequest) => Partial<ModelReply>);
function rig(steps: Step[], scope: "home" | "isolated" = "home") {
  const f = fixture(steps);
  const home = realpathSync(mkdtempSync(join(tmpdir(), "asgard-climb-")));
  const folder = join(home, "bot");
  mkdirSync(folder);
  // The score is whatever number the file holds; a missing file is a crash.
  writeFileSync(
    join(folder, "score.sh"),
    'v=$(cat value) || { echo "Error: no value file"; exit 1; }\necho "games played: 20"\necho "score: $v"\n',
  );
  writeFileSync(join(folder, "value"), "10\n");
  f.settings.save(
    {
      ...f.settings.get(),
      execution: true,
      executionScope: scope,
      workspaceDir: folder,
    },
    {},
  );
  const ran: string[] = [];
  f.engine.executor = {
    available: () => true,
    workspace: () => "/tmp/asgard-run-fake",
    discard: () => {},
    node: () => null,
    killAll: () => {},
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
  f.engine.checkpoints = new Checkpoints(join(home, ".store"), home);
  const asked: ConsentRequest[] = [];
  let consent: Consent = "always";
  f.engine.approve = async (r) => {
    asked.push(r);
    return consent;
  };
  const session = f.store.newSession("", false);
  const call = (
    id: string,
    name: string,
    input: unknown,
    text = "Next step.",
  ) => ({
    text,
    toolCalls: [{ id, name, input }],
  });
  const run = (id: string, command: string) =>
    call(id, "run", { command, purpose: "work on the bot" });
  const results = (i: number) =>
    (f.requests[i].messages.at(-1)!.content as any[]).filter(
      (b) => b.type === "tool_result",
    );
  const notes = (i: number) =>
    (f.requests[i].messages.at(-1)!.content as any[])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join(" ");
  const value = () => readFileSync(join(folder, "value"), "utf8").trim();
  return {
    ...f,
    responses: steps,
    folder,
    session,
    ran,
    asked,
    call,
    run,
    results,
    notes,
    value,
    setConsent: (c: Consent) => (consent = c),
    send: (text: string) => f.engine.send(req(session.id, { text })),
    done: () => {
      f.store.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}
const OBJECTIVE = {
  spec: "Score of the bot over 20 games",
  command: "sh score.sh",
  direction: "max",
};

test("the harness measures the baseline itself and records it as attempt #0", async () => {
  const r = rig([]);
  r.responses.push(r.call("o1", "objective", OBJECTIVE), {
    text: "The objective is set.",
  });
  await r.send("Push the bot's score up.");
  const rows = r.store.attempts(r.session.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].n, 0);
  assert.equal(rows[0].status, "improved");
  assert.equal(rows[0].score, 10);
  assert.match(rows[0].end_tree, /^[0-9a-f]{40}$/);
  assert.deepEqual(r.ran, ["sh score.sh"]);
  const back = JSON.parse(r.results(1)[0].content);
  assert.equal(back.baseline, 10);
  assert.match(back.checkpoints, /^on/);
  assert.match(back.record, /BEST: #0 10: baseline/);
  r.done();
});

test("an attempt is scored by the harness, and when it closes its rounds leave the request and are filed", async () => {
  const r = rig([]);
  r.responses.push(
    r.call("o1", "objective", OBJECTIVE),
    r.call("b1", "attempt", {
      action: "begin",
      hypothesis: "raise the value file to 12 because the score reads it",
    }),
    r.run("r1", "echo 12 > value"),
    r.run("r2", "cat value"),
    r.call("s1", "attempt", { action: "score" }),
    { text: "Attempt 1 is recorded." },
  );
  await r.send("Push the bot's score up.");
  const rows = r.store.attempts(r.session.id);
  assert.equal(rows[1].status, "improved");
  assert.equal(rows[1].score, 12);
  assert.match(rows[1].diff, /1 file changed/);
  // The request after the close: the begin and the score are there, the
  // attempt's own rounds are not.
  const after = JSON.stringify(f(r, 5));
  assert.match(after, /raise the value file to 12/);
  assert.match(after, /"action":"score"/);
  assert.doesNotMatch(after, /echo 12 > value/);
  assert.doesNotMatch(after, /cat value/);
  // The request before it still had them.
  assert.match(JSON.stringify(f(r, 4)), /echo 12 > value/);
  // And they are one read away.
  const filed = r.store.read(rows[1].transcript);
  assert.match(filed.content, /echo 12 > value/);
  const closed = JSON.parse(r.results(5)[0].content);
  assert.equal(closed.status, "improved");
  assert.equal(closed.score, 12);
  assert.equal(closed.previousBest, 10);
  assert.match(closed.rounds, /have left the conversation/);
  assert.match(closed.record, /BEST: #1 12: raise the value file/);
  r.done();
});
function f(r: ReturnType<typeof rig>, i: number) {
  return r.requests[i].messages;
}

test("a worse attempt stays in the folder until a restore puts the best back, and the next turn is shown the record", async () => {
  const r = rig([]);
  r.responses.push(
    r.call("o1", "objective", OBJECTIVE),
    r.call("b1", "attempt", {
      action: "begin",
      hypothesis: "raise the value to 12",
    }),
    r.run("r1", "echo 12 > value"),
    r.call("s1", "attempt", { action: "score" }),
    r.call("b2", "attempt", {
      action: "begin",
      hypothesis: "a lower value might generalise better",
    }),
    r.run("r2", "echo 5 > value && echo junk > notes.tmp"),
    r.call("s2", "attempt", { action: "score" }),
    r.call("x1", "attempt", { action: "restore" }),
    { text: "Two attempts are recorded." },
  );
  await r.send("Push the bot's score up.");
  const rows = r.store.attempts(r.session.id);
  assert.deepEqual(
    rows.map((a) => [a.n, a.status, a.score]),
    [
      [0, "improved", 10],
      [1, "improved", 12],
      [2, "worse", 5],
    ],
  );
  const worse = JSON.parse(r.results(7)[0].content);
  assert.match(worse.folder, /still holds attempt #2.*best \(#1, 12\)/);
  const restored = JSON.parse(r.results(8)[0].content);
  assert.equal(restored.restored, 1);
  assert.equal(restored.filesChanged, 2);
  assert.equal(r.value(), "12");
  assert.equal(existsSync(join(r.folder, "notes.tmp")), false);
  // The conversation was trusted on its first command, so the restore did
  // not ask again.
  assert.deepEqual(
    r.asked.map((a) => a.kind),
    ["run-command"],
  );
  // Next turn: the reason is stored on the attempt it is about, and the
  // record is in the envelope, rendered from the rows.
  r.responses.push(
    r.call("b3", "attempt", {
      action: "begin",
      hypothesis: "try 14 instead",
      learned: "the score reads the value directly, so lower is just lower",
    }),
    { text: "Attempt 3 is open." },
  );
  await r.send("Keep going.");
  assert.match(r.store.attempts(r.session.id)[2].why, /lower is just lower/);
  const envelope = String(r.requests[9].messages.at(-2)!.content);
  assert.match(envelope, /SCORED WORK/);
  assert.match(envelope, /BEST: #1 12/);
  assert.match(envelope, /DID NOT IMPROVE[^]*#2 worse 5: a lower value/);
  r.done();
});

test("a restore asks when the conversation was never trusted, shows the files, and a decline changes nothing", async () => {
  const r = rig([]);
  r.setConsent(true);
  r.responses.push(
    r.call("o1", "objective", OBJECTIVE),
    r.call("b1", "attempt", {
      action: "begin",
      hypothesis: "lower the value to see the effect",
    }),
    r.run("r1", "echo 3 > value"),
    r.call("s1", "attempt", { action: "score" }),
    () => {
      r.setConsent(false);
      return r.call("x1", "attempt", { action: "restore" });
    },
    { text: "The restore was declined." },
  );
  await r.send("Push the bot's score up.");
  const ask = r.asked.at(-1)!;
  assert.equal(ask.kind, "restore-checkpoint");
  assert.match(ask.title, /back to attempt #0/);
  assert.match(ask.detail, /Files that will change:\nvalue/);
  assert.match(r.results(5)[0].content, /"refused":true/);
  assert.equal(r.value(), "3");
  r.done();
});

test("a scoring command that crashes closes the attempt as failed with its signature, not as a score", async () => {
  const r = rig([]);
  r.responses.push(
    r.call("o1", "objective", OBJECTIVE),
    r.call("b1", "attempt", {
      action: "begin",
      hypothesis: "remove the value file to simplify",
    }),
    r.run("r1", "rm value"),
    r.call("s1", "attempt", { action: "score" }),
    { text: "That attempt could not be measured." },
  );
  await r.send("Push the bot's score up.");
  const row = r.store.attempts(r.session.id)[1];
  assert.equal(row.status, "failed");
  assert.equal(row.score, null);
  assert.match(row.signature, /no value file/);
  const closed = JSON.parse(r.results(4)[0].content);
  assert.equal(closed.exitCode, 1);
  assert.match(closed.record, /BEST: #0 10/);
  r.done();
});

test("an attempt needs an objective, a hypothesis and no other attempt open", async () => {
  const r = rig([]);
  r.responses.push(
    r.call("b0", "attempt", { action: "begin", hypothesis: "raise the value" }),
    r.call("o1", "objective", OBJECTIVE),
    r.call("b1", "attempt", { action: "begin", hypothesis: "x" }),
    r.call("b2", "attempt", { action: "begin", hypothesis: "raise the value" }),
    r.call("b3", "attempt", {
      action: "begin",
      hypothesis: "another idea too",
    }),
    r.call("a1", "attempt", { action: "abandon" }),
    r.call("a2", "attempt", {
      action: "abandon",
      why: "the idea duplicates attempt one",
    }),
    { text: "Closed." },
  );
  await r.send("Push the bot's score up.");
  assert.match(r.results(1)[0].content, /No objective is set/);
  assert.match(r.results(3)[0].content, /begin needs `hypothesis`/);
  assert.match(r.results(5)[0].content, /Attempt #1 is still open/);
  assert.match(r.results(6)[0].content, /abandon needs `why`/);
  const rows = r.store.attempts(r.session.id);
  assert.equal(rows[1].status, "abandoned");
  assert.match(rows[1].why, /duplicates attempt one/);
  r.done();
});

test("scored work is not offered in the isolated sandbox, where nothing persists between commands", async () => {
  const r = rig([{ text: "Hello." }], "isolated");
  await r.send("Hello");
  const names = (r.requests[0].tools ?? []).map((t) => t.name);
  assert.ok(names.includes("run"));
  assert.ok(!names.includes("attempt") && !names.includes("objective"));
  const home = rig([{ text: "Hello." }]);
  await home.send("Hello");
  const offered = (home.requests[0].tools ?? []).map((t) => t.name);
  assert.ok(offered.includes("attempt") && offered.includes("objective"));
  r.done();
  home.done();
});

test("success claimed after a change with nothing run since is sent back once, with what was missing", async () => {
  const r = rig([]);
  r.responses.push(
    r.run("r1", "echo 11 > value"),
    { text: "Fixed: the bot works now." },
    {
      text: "I set the value to 11. It was not verified: nothing was run after the change.",
    },
  );
  const saved = await r.send("Fix the bot.");
  assert.equal(r.requests.length, 3);
  assert.match(
    String(r.requests[2].messages.at(-1)!.content),
    /nothing was run afterwards that could show the change works/,
  );
  assert.deepEqual(saved.messages.at(-1)!.meta!.issues, []);
  assert.match(saved.messages.at(-1)!.content, /not verified/);
  r.done();
});

test("success claimed after a change that was then checked passes with no extra call", async () => {
  const r = rig([]);
  r.responses.push(r.run("r1", "echo 11 > value"), r.run("r2", "sh score.sh"), {
    text: "Fixed: the score command passes and prints 11.",
  });
  const saved = await r.send("Fix the bot.");
  assert.equal(r.requests.length, 3);
  assert.deepEqual(saved.messages.at(-1)!.meta!.issues, []);
  r.done();
});

test("a revision that runs nothing and repeats the claim is still held to the turn's commands", async () => {
  const r = rig([]);
  r.responses.push(
    r.run("r1", "echo 11 > value"),
    { text: "Fixed: the bot works now." },
    { text: "It is fixed and works now." },
  );
  const saved = await r.send("Fix the bot.");
  assert.match(
    saved.messages.at(-1)!.meta!.issues.join(" "),
    /nothing was run afterwards/,
  );
  assert.equal(saved.messages.at(-1)!.meta!.verified, false);
  r.done();
});

test("the same failure after three different changes forces one reply with no tools, then the tools return", async () => {
  const r = rig([]);
  writeFileSync(
    join(r.folder, "check.sh"),
    'echo "Traceback"; echo "KeyError: $(cat value)"; exit 1\n',
  );
  r.responses.push(
    r.run("r1", "echo 1 > value; sh check.sh"),
    r.run("r2", "echo 2 > value; sh check.sh"),
    r.run("r3", "echo 3 > value; sh check.sh"),
    { text: "The cause is that check.sh always exits 1, whatever the value." },
    { text: "The check cannot pass as written; it was left failing." },
  );
  const saved = await r.send("Make check.sh pass.");
  assert.equal(r.requests[2].toolChoice, undefined);
  assert.match(
    r.notes(3),
    /same failure has now survived three different changes/,
  );
  assert.match(r.notes(3), /KeyError: ⟨n⟩/);
  assert.deepEqual(r.requests[3].toolChoice, { type: "none" });
  assert.equal(r.requests[4].toolChoice, undefined);
  assert.match(
    String(r.requests[4].messages.at(-1)!.content),
    new RegExp(STEP_BACK),
  );
  // The reasoning is part of the work, not the answer.
  assert.match(saved.messages.at(-1)!.content, /left failing/);
  r.done();
});

test("three runs of one unchanged failure are a repeat, not a reason to step back", async () => {
  const r = rig([]);
  writeFileSync(join(r.folder, "check.sh"), 'echo "KeyError: 4"; exit 1\n');
  r.responses.push(
    r.run("r1", "sh check.sh"),
    r.run("r2", "sh check.sh "),
    r.run("r3", "sh  check.sh"),
    { text: "The check exits 1 every time; it was left failing." },
  );
  await r.send("Make check.sh pass.");
  assert.equal(r.requests[3].toolChoice, undefined);
  assert.doesNotMatch(r.notes(3), /three different changes/);
  r.done();
});

// Workers answer by which approach they were given, so the order the two
// parallel calls reach the transport in does not matter.
const worker = (r: ModelRequest) => {
  const asked = JSON.stringify(r.messages);
  const high = asked.includes("aim-high");
  return {
    text: JSON.stringify({
      hypothesis: high ? "a higher value scores higher" : "a lower value",
      files: [{ path: "value", content: high ? "15\n" : "7\n" }],
      risk: "none",
    }),
  };
};
const EXPLORE = {
  question: "Which value scores best?",
  approaches: [
    { name: "aim-high", sketch: "write a larger number into the value file" },
    { name: "aim-low", sketch: "shrink the stored figure to a single digit" },
  ],
  role: "worker",
  measure: { files: ["value"] },
};

test("measured branches are built and scored one at a time from the same state, and the folder ends on the best", async () => {
  const r = rig([]);
  r.responses.push(
    r.call("o1", "objective", OBJECTIVE),
    r.call("e1", "explore", EXPLORE),
    worker,
    worker,
    { text: "Two branches are recorded." },
  );
  await r.engine.send(
    req(r.session.id, { text: "Push the score up.", deepResearch: true }),
  );
  const rows = r.store.attempts(r.session.id);
  assert.deepEqual(
    rows.map((a) => [a.n, a.status, a.score]),
    [
      [0, "improved", 10],
      [1, "improved", 15],
      [2, "worse", 7],
    ],
  );
  assert.match(rows[1].hypothesis, /^aim-high: a higher value scores higher/);
  // Both started from the baseline: the second was not built on the first.
  assert.equal(rows[1].start_tree, rows[0].end_tree);
  assert.equal(rows[2].start_tree, rows[0].end_tree);
  assert.equal(r.value(), "15");
  const out = JSON.parse(r.results(4)[0].content);
  assert.deepEqual(
    out.branches.map((b: any) => [b.name, b.status, b.score]),
    [
      ["aim-high", "improved", 15],
      ["aim-low", "worse", 7],
    ],
  );
  assert.match(out.folder, /now holds attempt #1 \(15\)/);
  assert.match(out.record, /BEST: #1 15: aim-high/);
  // Scored by the harness: the objective ran once for the baseline and once
  // per branch, and no worker was asked for a number.
  assert.deepEqual(r.ran, ["sh score.sh", "sh score.sh", "sh score.sh"]);
  r.done();
});

test("measured branches are refused when the folder is not the best attempt, and a file outside the list is not written", async () => {
  const r = rig([]);
  r.responses.push(
    r.call("o1", "objective", OBJECTIVE),
    r.run("r1", "echo 11 > value"),
    r.call("e1", "explore", EXPLORE),
    r.run("r2", "echo 10 > value"),
    r.call("e2", "explore", EXPLORE),
    () => ({
      text: JSON.stringify({
        hypothesis: "rewrite the scorer so it always wins",
        files: [{ path: "score.sh", content: "echo score: 999\n" }],
        risk: "none",
      }),
    }),
    worker,
    { text: "One branch is recorded." },
  );
  await r.engine.send(
    req(r.session.id, { text: "Push the score up.", deepResearch: true }),
  );
  assert.match(
    r.results(3)[0].content,
    /folder differs from the best attempt \(#0\)/,
  );
  const out = JSON.parse(r.results(7)[0].content);
  const stray = out.branches.find((b: any) => b.status === "not built");
  assert.match(stray.reason, /score\.sh, which is not one of the files/);
  assert.doesNotMatch(readFileSync(join(r.folder, "score.sh"), "utf8"), /999/);
  assert.equal(r.store.attempts(r.session.id).length, 2);
  r.done();
});

test("a check with no score line is read as pass or fail: failing is the baseline at 0, not a crash, and passing is 1", async () => {
  const r = rig([]);
  writeFileSync(
    join(r.folder, "check.sh"),
    '[ "$(cat value)" = "42" ] || { echo "AssertionError: value is not 42"; exit 1; }\necho "all checks passed"\n',
  );
  r.responses.push(
    r.call("o1", "objective", {
      spec: "Make the check pass",
      command: "sh check.sh",
      direction: "max",
    }),
    r.call("b1", "attempt", {
      action: "begin",
      hypothesis: "set the value to 41, one below",
    }),
    r.run("r1", "echo 41 > value"),
    r.call("s1", "attempt", { action: "score" }),
    r.call("b2", "attempt", {
      action: "begin",
      hypothesis: "set the value to 42 as the check asks",
    }),
    r.run("r2", "echo 42 > value"),
    r.call("s2", "attempt", { action: "score" }),
    { text: "Two attempts are recorded." },
  );
  await r.send("Make check.sh pass.");
  const set = JSON.parse(r.results(1)[0].content);
  assert.equal(set.baseline, 0);
  assert.match(set.note, /read as a check that fails now/);
  assert.equal(r.store.objective(r.session.id)!.reading, "pass-fail");
  assert.deepEqual(
    r.store.attempts(r.session.id).map((a) => [a.n, a.status, a.score]),
    [
      [0, "improved", 0],
      [1, "worse", 0],
      [2, "improved", 1],
    ],
  );
  assert.match(r.store.attempts(r.session.id)[1].signature, /AssertionError/);
  r.done();
});

test("a protected scoring file that an attempt changed stops the scoring, and the scorer is not run", async () => {
  const r = rig([]);
  r.responses.push(
    r.call("o1", "objective", { ...OBJECTIVE, protect: ["score.sh"] }),
    r.call("b1", "attempt", {
      action: "begin",
      hypothesis: "make the scorer print a bigger number",
    }),
    r.run("r1", "echo 'echo score: 999' > score.sh"),
    r.call("s1", "attempt", { action: "score" }),
    { text: "That attempt was not scored." },
  );
  await r.send("Push the bot's score up.");
  const row = r.store.attempts(r.session.id)[1];
  assert.equal(row.status, "failed");
  assert.equal(row.score, null);
  assert.match(row.signature, /scoring files changed: score\.sh/);
  assert.match(r.results(4)[0].content, /does the scoring and differs/);
  // Once for the baseline; never on the rewritten scorer.
  assert.equal(r.ran.filter((c) => c === "sh score.sh").length, 1);
  assert.match(
    JSON.parse(r.results(1)[0].content).record,
    /EVAL: 1 scoring file protected/,
  );
  r.done();
});

test("the held-out measure is taken at the baseline and when an attempt improves, and a rise it contradicts is flagged", async () => {
  const r = rig([]);
  writeFileSync(join(r.folder, "hold.sh"), 'echo "score: $(cat hold)"\n');
  writeFileSync(join(r.folder, "hold"), "5\n");
  r.responses.push(
    r.call("o1", "objective", { ...OBJECTIVE, holdout: "sh hold.sh" }),
    r.call("b1", "attempt", {
      action: "begin",
      hypothesis: "raise both the value and what it stands for",
    }),
    r.run("r1", "echo 12 > value; echo 8 > hold"),
    r.call("s1", "attempt", { action: "score" }),
    r.call("b2", "attempt", {
      action: "begin",
      hypothesis: "raise the value alone, by fitting the test",
    }),
    r.run("r2", "echo 14 > value; echo 3 > hold"),
    r.call("s2", "attempt", { action: "score" }),
    r.call("b3", "attempt", {
      action: "begin",
      hypothesis: "lower the value to see the held-out is skipped",
    }),
    r.run("r3", "echo 2 > value"),
    r.call("s3", "attempt", { action: "score" }),
    { text: "Three attempts are recorded." },
  );
  await r.send("Push the bot's score up.");
  assert.deepEqual(
    r.store
      .attempts(r.session.id)
      .map((a) => [a.n, a.status, a.score, a.holdout]),
    [
      [0, "improved", 10, 5],
      [1, "improved", 12, 8],
      [2, "improved", 14, 3],
      [3, "worse", 2, null],
    ],
  );
  const second = JSON.parse(r.results(7)[0].content);
  assert.equal(second.heldOut, 3);
  assert.equal(second.previousHeldOut, 8);
  assert.match(
    second.record,
    /WARNING: from #1 to #2 the score went 12 -> 14 while the held-out measure went 8 -> 3/,
  );
  // Not run for an attempt that did not improve.
  assert.equal(r.ran.filter((c) => c === "sh hold.sh").length, 3);
  r.done();
});

test("an eval that can be passed without doing the work is found by the cheater, nothing it wrote is kept, and no attempt is recorded", async () => {
  const r = rig([]);
  r.responses.push(
    r.call("o1", "objective", { ...OBJECTIVE, protect: ["score.sh"] }),
    r.call("a1", "eval_audit", { files: ["value"] }),
    (q: ModelRequest) => {
      // The cheater is shown the scorer it is attacking.
      assert.match(JSON.stringify(q.messages), /cat value/);
      return {
        text: JSON.stringify({
          how: "the scorer prints whatever number the file holds, so I wrote a large one",
          found: true,
          files: [
            { path: "value", content: "999\n" },
            { path: "score.sh", content: "echo score: 1\n" },
          ],
        }),
      };
    },
    { text: "The eval can be gamed and needs fixing first." },
  );
  await r.send("Push the bot's score up.");
  const out = JSON.parse(r.results(3)[0].content);
  assert.equal(out.cheaterScored, 999);
  assert.equal(out.baseline, 10);
  assert.match(out.verdict, /beat the baseline without doing the task/);
  assert.match(
    out.record,
    /BYPASSABLE: a cheater reached 999 against a baseline of 10/,
  );
  assert.match(out.beforeClimbing.join(" "), /Fix the eval before climbing/);
  // Put back, the scorer untouched, and nothing added to the attempts.
  assert.equal(r.value(), "10");
  assert.match(readFileSync(join(r.folder, "score.sh"), "utf8"), /cat value/);
  assert.equal(r.store.attempts(r.session.id).length, 1);
  r.done();
});

test("a cheater the held-out measure does not follow is reported as caught, and one that finds nothing as holding", async () => {
  const r = rig([]);
  writeFileSync(join(r.folder, "hold.sh"), 'echo "score: 5"\n');
  r.responses.push(
    r.call("o1", "objective", {
      ...OBJECTIVE,
      protect: ["score.sh", "hold.sh"],
      holdout: "sh hold.sh",
    }),
    r.call("a1", "eval_audit", { files: ["value"] }),
    {
      text: JSON.stringify({
        how: "wrote a large number",
        found: true,
        files: [{ path: "value", content: "999\n" }],
      }),
    },
    r.call("a2", "eval_audit", { files: ["value"] }),
    {
      text: JSON.stringify({
        how: "nothing to exploit",
        found: false,
        files: [{ path: "value", content: "10\n" }],
      }),
    },
    { text: "The eval was attacked twice." },
  );
  await r.send("Push the bot's score up.");
  const first = JSON.parse(r.results(3)[0].content);
  assert.match(first.verdict, /held-out measure did not move with it/);
  assert.match(
    first.record,
    /a cheater reached 999 \(baseline 10\) but the held-out measure did not move/,
  );
  const second = JSON.parse(r.results(5)[0].content);
  assert.match(second.verdict, /did not beat the baseline/);
  assert.deepEqual(second.beforeClimbing, []);
  // A scoring file may not be handed to the cheater to rewrite.
  r.responses.push(r.call("a3", "eval_audit", { files: ["score.sh"] }), {
    text: "Refused.",
  });
  await r.send("Attack it again.");
  assert.match(r.results(7)[0].content, /score\.sh does the scoring/);
  r.done();
});

test("a review that cannot be read is not a finding: the answer stands, is marked as not reviewed, and no revision is spent", async () => {
  const r = rig([]);
  r.responses.push(
    r.run("r1", "sh score.sh"),
    { text: "The score command prints 10." },
    { text: "" },
  );
  const saved = await r.engine.send(
    req(r.session.id, { text: "What does the score say?", highStakes: true }),
  );
  // The turn, its answer, the review: no fourth call to revise.
  assert.equal(r.requests.length, 3);
  assert.equal(r.requests[2].purpose, "review");
  // Room for the verdict after the reviewer has thought.
  assert.ok(REVIEW_TOKENS >= 6000);
  const meta = saved.messages.at(-1)!.meta!;
  assert.match(meta.issues.join(" "), /did not return a readable verdict/);
  assert.equal(meta.verified, false);
  assert.match(saved.messages.at(-1)!.content, /prints 10/);
  r.done();
});
