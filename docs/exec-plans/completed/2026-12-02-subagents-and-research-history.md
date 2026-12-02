# Subagents, councils and research workers: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/subagents-and-research.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## Subagents

- With `depth` above 1, `explore` is a best-first search rather than one comparison (`Engine.bestFirst`, added 2026-12-01 at the user's request, for problems improved step by step).
- The limit is now checked before any branch is paid for; it used to be checked after all of them had run.

## Research workers, loop hints and citations

- What the top benchmarked harnesses converge on (read on 2026-10-25: Anthropic's multi-agent research post and advisor docs, the Terminal-Bench 2 leaders' papers and trial logs, MiroFlow, Atlas, NIS-Agent, Lemon) is already mostly here; three things were missing and are now in.
- MoRSE (arXiv:2608.09251, read 2026-11-15; `docs/morse-branching-decision.md` has the decision graph) was checked as a candidate shape for deep research and not adopted.
