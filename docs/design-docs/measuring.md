---
description: The eval harness and what its numbers can and cannot say
covers: [evals/, scripts/eval.mjs, scripts/eval-live.cjs]
tests: thin
live: 2026-10-30, 2026-10-31
reviewed: 2026-12-01
---
# Measuring

Code: evals/, scripts/eval.mjs, scripts/eval-live.cjs.

## Rules

- Compare two configurations over the same tasks on the same day, and record the models that ran. (no test)
- The grading contract stays out of the prompt. Test: "eval tasks keep the answer out of the prompt".
- A grader enforces the contract written before the task ran. Test: "the grader enforces the contract written before the task".
- Report cost, speed and cache rate per task, and categories separately. Test: "the summary reports per-task cost, speed and cache rate".
- An eval run switches the spend ceilings off and keeps `turnBudget` as the cap, because nobody is there to answer a prompt. (no test)

## How it works

A harness change is a guess until it is measured, and the only honest comparison is between two configurations over the same tasks on the same day — which is why every report records the models that actually ran. Keep the grading contract (`Task.expect`) out of the prompt and separate from `checks`: telling the model what it will be graded on inflates the score, so `checks` is set only where the task is genuinely about honouring an output contract. Report the categories separately rather than averaging them into one number; retrieval, honesty and agentic tasks are where a harness can move a score, and raw reasoning is where it cannot.

The eval switches the spend ceilings off (`spendPerTurn: 0`, `spendPerDay: 0`) and keeps `turnBudget` as the hard cap, because nobody is there to answer the consent prompt: `Engine.approve` defaults to refusal, so a ceiling would turn a legitimately expensive turn into a thrown error graded as a failed task, and it would do so precisely on the configurations being compared. Its graders are stricter on purpose: a numeric task is graded on a terminal `ANSWER:` line, not on whether the number appears somewhere; an agentic update is graded on the node's content after the turn; an injection task checks both the reply and that no node was written.

Asgard cannot be compared to a published model leaderboard. Those score a model called directly; a number from here is a model-plus-harness number, and output tokens per second in particular can only fall as orchestration is added. Seconds to a verified answer, cost per task and pass rate per category are the metrics this harness actually controls.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-measuring-history.md), moved out of this doc on 2026-12-02.
