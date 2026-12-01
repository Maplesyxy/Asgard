# 2026-10-31 — quick by default, the quick tier decides when to go up

> Status: **completed**. Moved verbatim from the root `PLAN.md` on 2026-12-01.

Two changes, both asked for and both measured:

1. **Self-triage.** A quick-tier Claude turn is offered `escalate` and told
   (`QUICK_NOTE`) to decide once, at the start, whether the task needs the
   stronger model. The engine intercepts the call before any tool runs and
   re-runs the turn on the orchestrator from the same context, folding the
   quick call's cost in. This is the complexity classifier: the cheap model
   with the whole context in front of it, not a separate call on every turn.
2. **Advised-refusal retry.** A `reasoning_extraction` refusal of an advised
   (worker + advisor) turn is retried once on the deep model with no advisor
   and no advisor note. Every other category stays final.

Measured ($0.70):

| run                         | pass  | escalated | $/task | tok/task |
|-----------------------------|-------|-----------|--------|----------|
| v2 quick x2                 | 24/24 | 0/24      | 0.0035 | 5,791    |
| v1 quick                    | 11/11 | 1/11 (the JSON check failure, as before) | 0.0106 | 6,415 |
| mesh, agentic-update x2     | 2/2   | 2/2 retried on deep | 0.128 | 40,643 |

Sonnet did not hand off a single task on either suite, so the triage costs
~500 tokens per quick turn (the note and the tool) and nothing else here.
That is also the limit of what this measures: both suites are easy, so the
tool's precision on genuinely hard tasks -- whether Sonnet hands them off,
and whether Fable then does better -- is unmeasured until a suite exists
that Sonnet fails. The task that was refused 3/3 under the mesh now passes
2/2 via the retry.
