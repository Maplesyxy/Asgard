import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error a plain module with no types of its own
import { renderSteps, stepIssues } from "../scripts/plan-steps.mjs";

const plan = (steps: unknown[]) => ({
  file: "active/2026-12-02-example.md",
  steps,
});

test("a plan step is ticked only with its evidence and a date beside it", () => {
  assert.deepEqual(
    stepIssues(
      plan([
        {
          n: 1,
          step: "Build it.",
          done: true,
          evidence: "npm test",
          date: "2026-12-02",
        },
        { n: 2, step: "Run it live.", done: false },
      ]),
    ),
    [],
  );
  assert.match(
    stepIssues(
      plan([{ n: 1, step: "Build it.", done: true, date: "2026-12-02" }]),
    )[0],
    /done with no evidence/,
  );
  assert.match(
    stepIssues(
      plan([{ n: 1, step: "Build it.", done: true, evidence: "npm test" }]),
    )[0],
    /done with no date/,
  );
  assert.match(
    stepIssues(
      plan([{ n: 1, step: "Build it.", done: false, evidence: "soon" }]),
    )[0],
    /not done/,
  );
});

test("a plan step cannot grow into an essay, and step numbers are distinct", () => {
  assert.match(
    stepIssues(plan([{ n: 1, step: "x".repeat(321), done: false }]))[0],
    /over 320 characters/,
  );
  assert.match(
    stepIssues(
      plan([
        {
          n: 1,
          step: "Build.",
          done: true,
          evidence: "y".repeat(321),
          date: "2026-12-02",
        },
      ]),
    )[0],
    /evidence over 320/,
  );
  assert.match(
    stepIssues(
      plan([
        { n: 1, step: "One.", done: false },
        { n: 1, step: "Two.", done: false },
      ]),
    )[0],
    /distinct whole numbers/,
  );
  assert.match(
    stepIssues({ file: "notes.md", steps: [] })[0],
    /dated plan name/,
  );
});

test("the checklist a plan shows is written from the rows", () => {
  assert.equal(
    renderSteps([
      {
        n: 1,
        step: "Build it.",
        done: true,
        evidence: "npm test, 12 pass.",
        date: "2026-12-02",
      },
      { n: 2, step: "Run it live.", done: false },
    ]),
    "- [x] 1. Build it. Verified 2026-12-02: npm test, 12 pass.\n- [ ] 2. Run it live.",
  );
});
