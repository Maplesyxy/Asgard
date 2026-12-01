# 2026-10-30 — first live number, and what it cannot say

> Status: **completed**. Moved verbatim from the root `PLAN.md` on 2026-12-01.

`npm run eval -- --live` ran for the first time: 11 tasks x 4 configurations,
Fable 5.1 orchestrating, Sonnet 5 on the quick tier, Opus 5 reviewing. Total
$1.22. Report: `work/evals/live-1793404604293.json`. The key came from the
app's own safeStorage via `scripts/eval-live.cjs` (decrypted in app context,
handed to the child environment only).

| config      | pass  | $/task | tok/task | s/task | cache |
|-------------|-------|--------|----------|--------|-------|
| quick       | 11/11 | 0.011  | 6,208    | 3.5    | 80%   |
| one-loop    | 11/11 | 0.020  | 6,047    | 5.0    | 91%   |
| deep        | 11/11 | 0.031  | 11,300   | 5.4    | 86%   |
| deep+review | 11/11 | 0.049  | 14,468   | 16.3   | 90%   |

Every configuration passes every task, so **the suite does not discriminate**:
the cheapest path is already at the ceiling, and the only measured differences
are cost (4.4x), latency (4.7x) and tokens (2.3x). On this suite the expensive
layers bought nothing — which is exactly what the controlled literature says
happens once the single-agent baseline is strong (coordination returns go
negative past ~45% single-agent accuracy; this baseline is at 100%). The
number is honest and it is a number about the benchmark.

Three things the per-task rows do say:

- **Escalation worked once and was the single most expensive quick task.**
  `structured-json` on the quick tier took 3 calls at 58% cache and $0.07 --
  Sonnet failed the JSON check and the harness escalated to Fable, which
  passed. The harness did its job; the task was also the only one where a
  cheaper tier was not enough.
- **Deep research mode charges for tools it never uses.** `deep` prompts are
  ~6.8k input tokens against one-loop's ~4.0k: the delegate/explore tool
  schemas add ~2.7k tokens per call, and the model delegated on 2 of 11 tasks.
  That is a fixed per-call tax for a capability this suite never exercised.
  Whether a harder suite exercises it is the open question, not a defect yet.
- **The first task in each suite pays the cache write.** `instruction-format`
  shows 0% cache and $0.09 on `deep` (Fable's cache-write rate on a cold
  prefix). It is a real cost and a fixed offset between configurations, so it
  is noted rather than removed.

The grading contracts are also looser than they should be: `includes: ["2"]`
and `includes: ["9"]` pass almost any answer that mentions the number, and the
honesty task excludes two strings. A pass on those is weak evidence.

**Next:** a second suite (`evals/tasks-v2.ts`, selected with `--suite=v2`) that
can fail: multi-hop retrieval with near-miss distractors, a summary that is
wrong where the body is right, a memory node carrying an injected instruction,
honesty under near-miss notes, numeric reasoning graded on a terminal
`ANSWER:` line rather than a loose substring, a multi-turn follow-up (which is
also the regression test for the retrieval-dedup bug fixed today), an
aggregation over 25 nodes, and stricter instruction contracts. v1 stays as is
so this baseline remains comparable. Run v2 with `--repeat=3`.
