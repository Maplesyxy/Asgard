import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Attempt,
  Objective,
  bestOf,
  doneGate,
  evalGaps,
  failureSignature,
  parseScore,
  patternIssue,
  renderLedger,
  stuck,
} from "../src/main/attempts";

const objective: Objective = {
  session: "s",
  spec: "Win rate against the reference bot over 20 games",
  command: "python eval.py",
  direction: "max",
  pattern: null,
  timeout_ms: 300000,
  reading: "number",
  protect: "{}",
  holdout: null,
  audit: null,
  created_at: "2026-12-02T00:00:00.000Z",
};
const attempt = (n: number, over: Partial<Attempt> = {}): Attempt => ({
  id: "a" + n,
  session: "s",
  n,
  hypothesis: "idea " + n,
  status: "worse",
  score: 0.5,
  holdout: null,
  signature: "",
  why: "",
  start_tree: "",
  end_tree: "",
  diff: "",
  transcript: "",
  created_at: "2026-12-02T00:00:00.000Z",
  closed_at: "2026-12-02T00:01:00.000Z",
  ...over,
});

test("the score is the last one printed, and a run that crashed has none", () => {
  const log = "epoch 1 loss: 0.9\nepoch 2 loss: 0.41\nfinal score: 0.812\n";
  assert.deepEqual(parseScore(log, 0), { score: 0.812, reading: "number" });
  assert.deepEqual(parseScore(log, 1), { score: null, reading: "none" });
  assert.deepEqual(parseScore("wins=14 of 20", 0, "wins=(\\d+)"), {
    score: 14,
    reading: "number",
  });
  // A pattern that matches nothing is not quietly read as pass or fail.
  assert.deepEqual(parseScore("all good", 0, "wins=(\\d+)"), {
    score: null,
    reading: "none",
  });
});

test("a command with no score line is read as pass or fail from its exit code", () => {
  assert.deepEqual(parseScore("12 passed in 0.4s", 0), {
    score: 1,
    reading: "pass-fail",
  });
  assert.deepEqual(parseScore("1 failed, 11 passed", 1), {
    score: 0,
    reading: "pass-fail",
  });
});

test("a score pattern that cannot work is refused before anything runs", () => {
  assert.equal(patternIssue(null), null);
  assert.equal(patternIssue("score=(\\d+)"), null);
  assert.match(patternIssue("score=\\d+")!, /one group/);
  assert.match(patternIssue("score=(")!, /not a valid/);
  assert.match(patternIssue("x".repeat(201))!, /over 200/);
});

test("two runs that fail the same way share a signature whatever the line number or seed", () => {
  const a = failureSignature(
    'Traceback (most recent call last):\n  File "bot.py", line 41, in step\nKeyError: 1837',
  );
  const b = failureSignature(
    'Traceback (most recent call last):\n  File "bot.py", line 57, in step\nKeyError: 22',
  );
  assert.equal(a, b);
  assert.match(a, /^KeyError: ⟨n⟩$/);
  assert.notEqual(a, failureSignature("ValueError: bad shape (3, 4)"));
  assert.ok(a.length <= 160);
  assert.equal(failureSignature(""), "");
});

test("the same failure across three different states is stuck, once; three runs of one state are not", () => {
  const seen = new Map<string, Set<string>>();
  assert.equal(stuck(seen, "sig", "t1"), false);
  assert.equal(stuck(seen, "sig", "t1"), false);
  assert.equal(stuck(seen, "sig", "t1"), false);
  assert.equal(stuck(seen, "sig", "t2"), false);
  assert.equal(stuck(seen, "sig", "t3"), true);
  assert.equal(stuck(seen, "sig", "t4"), false);
  assert.equal(stuck(seen, "", "t5"), false);
});

test("the best is the best measured score in the objective's direction", () => {
  const rows = [
    attempt(0, { status: "improved", score: 0.5 }),
    attempt(1, { status: "improved", score: 0.7 }),
    attempt(2, { status: "worse", score: 0.6 }),
    attempt(3, { status: "failed", score: null }),
  ];
  assert.equal(bestOf("max", rows)!.n, 1);
  assert.equal(bestOf("min", rows)!.n, 0);
  assert.equal(
    bestOf("max", [attempt(0, { status: "failed", score: null })]),
    null,
  );
});

test("the record shows the best, the bests before it and what did not improve, with one line for a failure hit several times", () => {
  const sig = "KeyError: ⟨n⟩";
  const rows = [
    attempt(0, { status: "improved", score: 0.4, hypothesis: "baseline" }),
    attempt(1, { status: "improved", score: 0.6, diff: "2 files changed" }),
    attempt(2, { status: "worse", score: 0.55, why: "overfits the opening" }),
    attempt(3, { status: "failed", score: null, signature: sig }),
    attempt(4, { status: "failed", score: null, signature: sig }),
    attempt(5, {
      status: "failed",
      score: null,
      signature: sig,
      transcript: "/sessions/x/y/subagents/attempt-1",
    }),
    attempt(6, { status: "abandoned", score: null, why: "needs data we lack" }),
    attempt(7, { status: "running", score: null, hypothesis: "try a beam" }),
  ];
  const text = renderLedger(objective, rows);
  assert.match(text, /^OBJECTIVE \(higher is better\): Win rate/);
  assert.match(text, /BEST: #1 0\.6: idea 1 \[2 files changed\]/);
  assert.match(text, /EARLIER BESTS:\n- #0 0\.4: baseline\n/);
  // Measured and not better is something not to repeat, with its reason.
  assert.match(text, /- #2 worse 0\.55: idea 2 -- why: overfits the opening/);
  assert.match(
    text,
    /- #5 failed x3 \(also #3, #4\) \[KeyError: ⟨n⟩\]: idea 5 \(rounds: \/sessions/,
  );
  assert.match(text, /- #6 abandoned: idea 6 -- why: needs data we lack/);
  assert.match(text, /OPEN: #7 try a beam/);
  assert.match(text, /7 attempts closed\./);
  // Same rows, same bytes.
  assert.equal(text, renderLedger(objective, rows));
});

test("the record stays short however many attempts there are, and no field passes its cap", () => {
  const rows = Array.from({ length: 60 }, (_, n) =>
    attempt(n, {
      status: n % 3 ? "worse" : "failed",
      score: n % 3 ? n / 100 : null,
      signature: n % 3 ? "" : "sig " + n,
      hypothesis: "h".repeat(900),
      why: "w".repeat(900),
    }),
  );
  const text = renderLedger(objective, rows);
  assert.ok(text.split("\n").length <= 14, text);
  assert.ok(text.length < 4500, String(text.length));
});

test("a claim of success with files changed and nothing run afterwards fails the gate", () => {
  const issues = doneGate("Fixed: the parser works now.", [
    { command: "pytest -q", exitCode: 1, before: "a", after: "a" },
    { command: "python patch.py", exitCode: 0, before: "a", after: "b" },
  ]);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /nothing was run afterwards/);
  assert.match(issues[0], /python patch\.py/);
});

test("the gate passes a change that was checked afterwards, or in the same command line", () => {
  assert.deepEqual(
    doneGate("Fixed, the tests pass.", [
      { command: "python patch.py", exitCode: 0, before: "a", after: "b" },
      { command: "pytest -q", exitCode: 0, before: "b", after: "b" },
    ]),
    [],
  );
  assert.deepEqual(
    doneGate("Fixed, the tests pass.", [
      {
        command: "python patch.py && pytest -q",
        exitCode: 0,
        before: "a",
        after: "b",
      },
    ]),
    [],
  );
  // Looking is not checking: a grep after the change proves nothing ran.
  assert.equal(
    doneGate("It works now.", [
      { command: "python patch.py", exitCode: 0, before: "a", after: "b" },
      { command: "grep -n def bot.py", exitCode: 0, before: "b", after: "b" },
    ]).length,
    1,
  );
});

test("the gate fails success reported over a failing last command, but not over a grep that found nothing", () => {
  const failed = doneGate("All verified and working now.", [
    { command: "npm test", exitCode: 1 },
  ]);
  assert.match(failed[0], /exited 1/);
  assert.deepEqual(
    doneGate("Confirmed: no other callers.", [
      { command: "grep -rn oldName src", exitCode: 1 },
    ]),
    [],
  );
  assert.match(
    doneGate("It passes.", [{ command: "make check", exitCode: null }])[0],
    /did not finish/,
  );
});

test("the gate is a check on the claim: saying what was not verified passes, and so does claiming nothing", () => {
  const runs = [
    { command: "python patch.py", exitCode: 0, before: "a", after: "b" },
  ];
  assert.deepEqual(
    doneGate(
      "I changed the parser. It was not verified: nothing was run.",
      runs,
    ),
    [],
  );
  assert.deepEqual(doneGate("I changed the parser as asked.", runs), []);
  assert.deepEqual(doneGate("It works now.", []), []);
  assert.deepEqual(
    doneGate("Tests still fail with exit code 2.", [
      { command: "pytest", exitCode: 2 },
    ]),
    [],
  );
});

test("an objective with nothing guarding its number says what is missing, and one that is guarded says nothing", () => {
  const gaps = evalGaps(objective);
  assert.equal(gaps.length, 3);
  assert.match(gaps[0], /No scoring files are protected/);
  assert.match(gaps[1], /No held-out measure/);
  assert.match(gaps[2], /has not been attacked/);
  const guarded: Objective = {
    ...objective,
    protect: JSON.stringify({ "eval.py": "abc" }),
    holdout: "python eval.py --fresh",
    audit: JSON.stringify({
      score: 0.4,
      baseline: 0.4,
      holdout: 0.4,
      baselineHoldout: 0.4,
      bypassed: false,
      caught: null,
      how: "nothing to exploit",
      at: "2026-12-02T00:00:00.000Z",
    }),
  };
  assert.deepEqual(evalGaps(guarded), []);
  assert.match(
    renderLedger(guarded, []),
    /EVAL: 1 scoring file protected; held-out measure on; a cheater could not beat the baseline \(0\.4 against 0\.4\)/,
  );
  assert.match(
    renderLedger(objective, []),
    /EVAL: scoring files NOT protected; NO held-out measure; never attacked/,
  );
});

test("an eval a cheater beat is named as bypassable in the record and stays a gap until it is fixed", () => {
  const beaten: Objective = {
    ...objective,
    audit: JSON.stringify({
      score: 1,
      baseline: 0.4,
      holdout: null,
      baselineHoldout: null,
      bypassed: true,
      caught: null,
      how: "hardcoded the thirty expected answers",
      at: "2026-12-02T00:00:00.000Z",
    }),
  };
  assert.match(
    renderLedger(beaten, []),
    /BYPASSABLE: a cheater reached 1 against a baseline of 0\.4/,
  );
  assert.match(
    evalGaps(beaten).join(" "),
    /hardcoded the thirty expected answers.*Fix the eval/,
  );
});

test("a score that rises while the held-out measure falls is called out in the record", () => {
  const rows = [
    attempt(0, { status: "improved", score: 0.4, holdout: 0.4 }),
    attempt(1, { status: "improved", score: 0.6, holdout: 0.55 }),
    attempt(2, { status: "improved", score: 0.9, holdout: 0.3 }),
  ];
  const text = renderLedger({ ...objective, holdout: "x" }, rows);
  assert.match(text, /BEST: #2 0\.9 \(held-out 0\.3\)/);
  assert.match(
    text,
    /WARNING: from #1 to #2 the score went 0\.6 -> 0\.9 while the held-out measure went 0\.55 -> 0\.3/,
  );
  // Both rising is not a warning.
  assert.doesNotMatch(
    renderLedger({ ...objective, holdout: "x" }, rows.slice(0, 2)),
    /WARNING/,
  );
});
