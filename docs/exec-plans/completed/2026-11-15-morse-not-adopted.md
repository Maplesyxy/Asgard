# 2026-11-15 — MoRSE checked as a shape for deep research; not adopted

> Status: **completed** (decision: not adopted). Moved verbatim from the root `PLAN.md` on 2026-12-01.

Read arXiv:2608.09251 (MoRSE, Yale, Aug 2026) end to end against the
engine. Decision graph and mapping table in
`docs/morse-branching-decision.md`. Short form: the dependency-DAG layer is
already how a deep turn runs (plan in text, independent delegates in one
batch, dependent rounds sequenced by the orchestrator, fresh worker contexts
holding only merged upstream material); the layers that carry 70-90% of the
paper's measured uplift are LoRA experts plus RL, which need weights we do
not have; and the paper's own numbers put the structure alone below the
single agent on its strongest backbone and on held-out tasks, which matches
our deep = quick at 7x result. One transferable piece, gated on evidence: a
rule-based admissibility gate on each delegate result with one local
regeneration. Adopt only if the hard suite shows a quick-tier failure that
traces to a delegate artifact that was wrong on entry.
