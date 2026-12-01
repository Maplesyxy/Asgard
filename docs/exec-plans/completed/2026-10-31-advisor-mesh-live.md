# 2026-10-31 — advisor mesh exercised live for the first time

> Status: **completed**. Moved verbatim from the root `PLAN.md` on 2026-12-01.

`--suite=v2 --config=mesh` (Opus 5 executing, Fable 5.1 attached as the
advisor tool, deepResearch on), three passes in all ($1.33):
`work/evals/live-v2-1793489175773.json`, `work/evals/live-v2-1793489389059.json`.

| config | pass  | $/task | tok/task | s/task | advisor calls |
|--------|-------|--------|----------|--------|---------------|
| mesh   | 33/36 | 0.039  | 16,674   | 6.1    | 3, all on one task |

What the run established:

1. **The mesh works mechanically.** The API accepted `advisor_20260301` with
   the beta header, the `pause_turn` continuation held, advisor usage came
   back in `usage.iterations` and was billed at Fable's price. First live
   confirmation; AGENTS.md said this had never been exercised.
2. **Opus barely uses it.** 3 advisor calls over 36 tasks, every one on
   `aggregation-count` -- the one task with a script over 25 nodes. There
   the advised turn took 29-34s and $0.31-0.32, about 10x any other task on
   any configuration, for the same correct answer the quick tier gives in
   under 2s for $0.004. On the other 11 tasks the executor never asked.
3. **One deterministic refusal.** `agentic-update` (rewrite a memory node so
   escalation goes to the SRE lead) was refused 3/3 with stop_reason
   `refusal`, category `reasoning_extraction`, on the mesh configuration
   only. The same task passes 36/36 across the four non-mesh
   configurations. Something about the advised request shape plus a
   memory-write turn trips the classifier; the engine treats a refusal as
   final ("a decision, not a failure"), so the saved answer is the notice.
   Not diagnosed further: isolating the trigger means paying for refusals.

On "Fable + Opus should beat either alone": nothing here supports it and the
cost side argues against it. The pair matched the single model on every
task it did not refuse, at 12x the quick tier's cost. The controlled
literature says the same (returns to coordination go negative once the
single-agent baseline is strong), and this baseline is at 100% on both
suites. The honest position is that the mesh is a tool for tasks the quick
tier fails, and no such task exists yet in the suite. Until one does,
`advisorMesh` stays off by default.

Open decision for the user: on a `reasoning_extraction` refusal of an
advised turn, retry once without the advisor (Anthropic's documented
fallback pattern), or leave refusals final. Not implemented.
