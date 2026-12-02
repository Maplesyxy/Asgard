# Tiers and routing: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/tiers-and-routing.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## Tiers

- Fable 5.1 binds replayed thinking blocks to the conversation that produced them: the system prompt, the tool list and every earlier message must be byte-identical to when the block was produced, or (on accounts created from 2026-08-31) the request is a 400.
- The tool loop keeps its tool list fixed (the spend ceiling switches to `tool_choice: none` rather than dropping tools) but `clearStaleResults` still edits earlier results in place, so every Claude request sends `thinking.block_binding.prefix_mismatch_behavior: "drop_block"` under the `thinking-binding-controls-2026-08-01` beta (`BETAS` in providers.ts): a mismatch drops that turn's earlier thinking instead of failing the request.

## Removed: one loop and the advisor mesh

- Both were settings until 2026-12-01 and both were removed because the measurements never justified them.
- **One loop** (`singleLoop`) sent every ordinary turn to the deep tier so the model, the cache and the tool list never changed mid-conversation. Over 23 eval tasks x 3 runs (2026-10-31) the deep tier matched the quick tier on every task at 7x the cost. It was turned off by default that day and nobody had a reason to turn it back on.
- **Advisor mesh** (`advisorMesh`) ran the loop on the worker model with the deep model attached through Anthropic's advisor tool (`advisor_20260301`, beta `advisor-tool-2026-03-01`). Exercised live on 2026-10-31 over three passes of the v2 eval: the request shape, pause continuation and advisor billing all held, Opus asked the advisor on 3 of 36 tasks, and nothing it did beat the quick tier, at 12x the cost. It also produced one deterministic refusal: an advised memory-update turn was declined 3/3 as `reasoning_extraction` while the same turn passed 36/36 unadvised.
- The details of both experiments are in [the mesh plan](2026-10-31-advisor-mesh-live.md) and [quick by default](2026-10-31-quick-by-default.md).
