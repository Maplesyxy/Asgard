---
description: Deep/quick/worker, self-triage, latency; one loop and the advisor mesh removed 2026-12-01
covers: [src/main/engine.ts, src/main/providers.ts]
tests: yes
live: 2026-10-30 and 2026-10-31 observations predate the 2026-12-04 routing changes; current behavior not verified live
reviewed: 2026-12-04
---
# Tiers and routing

Code: src/main/engine.ts (`route`, `answer`, `orchestrating`), src/main/providers.ts (`modelFor`, `priceFor`, the Anthropic transport).

## Rules

- An ordinary turn is one quick-tier call, with no classifier. Test: "an ordinary turn is one quick-tier call, with no classifier".
- Deep research and high stakes run on the orchestrator. Tests: "deep research runs the orchestrator tier and offers delegation", "a high-stakes turn uses the orchestrator even without deep research".
- The quick tier may hand a turn up once, before doing the work. Test: "the quick tier can hand a hard turn to the orchestrator before starting it".
- A failed check escalates to Claude's orchestrator, never to another vendor. Test: "a failed check escalates the quick tier to the orchestrator, never to DeepSeek".
- A refusal is final. Test: "a refusal is final whatever its category: no retry on another tier".
- Each tier is priced from its own table. Test: "each tier is priced from its own table".
- A stored model or price the user chose is never migrated. Test: "the Opus orchestrator default moves to Fable, worker and chosen models stay".
- A failed provider call says which provider, model and endpoint host it was aimed at and how it failed (HTTP status, a system error code or a timeout), and never the provider's error body, the endpoint's path or a key. Tests: "a failed provider call names the provider, model, endpoint host and status, never the error body", "an unreachable endpoint is reported by its system error code, not as a bare failure".
- Do not bring back one loop or the advisor mesh without a measurement that says to. (no test)

## How it works

### Tiers

Claude is built in and runs at three tiers, all Anthropic, all configurable in Settings: `deep` (`anthropicModel`, the orchestrator — Fable 5.1 by default: it thinks and decides), `quick` (`anthropicQuickModel`, ordinary turns — Sonnet 5) and `worker` (`anthropicWorkerModel`, delegated sub-tasks, digests and compaction — Opus 5). Flipping Deep research on, or the quick tier calling `escalate`, is what moves a turn from Sonnet to Fable. Opus never orchestrates, it only does the bulk work the orchestrator hands down. `ModelRequest.tier` selects the model id and the price table; `modelFor`/`priceFor` are the only places that mapping lives.

A config still holding a previous release's orchestrator default (`RETIRED_DEFAULTS`, compared by value so price tables count too) is moved to the current one on read; the worker is never migrated, because a stored Haiku worker is cheaper than the Opus default and may be a choice, and any model or price the user typed is kept.

Fable 5.1 and Opus 5 can decline a request (`stop_reason: "refusal"`). The Anthropic transport turns that into a notice in `ModelReply.text` and sets `ModelReply.refused`; the engine logs it as `refused` and neither raises the budget, escalates to `deep`, nor convenes a review for it, because every one of those would re-ask the same question. The stored transcript holds text only, so the only replayed blocks are this turn's. The append-only fix is server-side context editing (see Context and caching).

`Engine.route` is synchronous: an ordinary turn goes straight to `quick`, and `deepResearch` or `highStakes` goes to `deep`. The complexity classifier is the quick tier itself: a quick-tier Claude turn is offered the `escalate` tool and told (`QUICK_NOTE`) to decide once, at the start, whether the task needs the stronger model; the engine intercepts that call before any tool runs and re-runs the turn on the orchestrator (`deep`) from the same context, with the quick call's cost folded in. A separate classifier call would cost a call on every turn to make the same judgement with less context.

A failed deterministic check escalates to `deep` regardless of where the answer came from. ChatGPT, Gemini and DeepSeek are reachable only when the user picks them in the composer; a chat the user locked ignores that choice and stays on Claude. A private node in context no longer overrides the choice -- it is withheld from whoever serves the turn instead.

### When a call fails

`Clients.complete` turns every transport failure into a `ProviderError` whose message is a fixed sentence chosen by status, followed by what the call was aimed at and how it failed: `Provider request failed. Check the endpoint, model and connection. DeepSeek model deepseek-chat at api.deepseek.com: HTTP 500.` With no response at all the ending is `no response (ENOTFOUND)`, `timed out with no response` or `no response`. That line is the whole diagnosis the app offers: Astro has no tool that reads Settings, the source or endpoint health, and is not being given one, so the banner has to carry enough for the user to act on or paste into a chat.

The detail (`FailureDetail`) is built only from what the app already holds: the provider label, the model id and the host of the endpoint from Settings (`endpointHost` drops path, query and userinfo), the HTTP status, and a system error code found on the error's cause chain (`failureCause`, which accepts only an upper-case identifier and never reads a message). The provider's error body is still never read, so nothing the provider echoes back can reach the renderer. A free-pool failure after text has streamed names the pooled model and its host; pool exhaustion keeps its own message.

### The loop

A turn is one context from plan to answer on whichever tier serves it. Ordinary turns are bounded by `toolRounds` and `turnBudget` (a spend ceiling per turn: when reached, the next call offers no tools and carries a `<system-reminder>` to answer from what it has). Auto-loop turns bypass these round and spend limits and continue until reviewer satisfaction or user cancellation. The system prompt tells the model to write its plan in its text on the first turn and revise it as results arrive, and to batch independent tool calls (they run in parallel). A quick-tier turn that fails a deterministic check escalates to `deep`, which the eval saw work (Sonnet failed a JSON contract once; Fable took the turn over and passed).

Pool calls have a known zero price; zero must not be treated as missing pricing data by the spend gate. When a non-private session selects the free pool, auto-loop satisfaction checks and high-stakes review stay on the pool instead of silently invoking a paid Claude route. Pool exhaustion is surfaced as a pool failure. Tests: "a free-pool auto-loop is reviewed on the pool, and nothing asks to spend", "a free-pool turn outside a loop never asks to spend either".

A review that fails is revised on `deep`.

Delegated and consulted models are folded into that loop rather than kept as separate agents with hidden state: a `delegate` or `consult` request carries `orchestratorReasoning` (the orchestrator's thinking so far this turn, `Engine.reasoningSoFar`, last 2500 chars) and the sub-model's own reasoning comes back in the result alongside its answer. Both briefs tell the sub-model to engage with that reasoning. Reasoning is still never persisted: `turnThoughts` lives in memory for the turn only.

Cache hygiene, per Anthropic's guidance: static first (system block: ASTRO, the skills index, the approved rules; then tools), dynamic last (the memory envelope is a `<system-reminder>` user message after the settled history), breakpoints on the system block, the last tool, the last settled message and one rolling breakpoint inside the tool loop. Web tools are offered whenever the session allows them and refused at dispatch on a turn that is handling private memory, so availability changes do not rewrite the cached prefix.

### Removed: one loop and the advisor mesh

They are recorded here so they are not built again without new evidence.

What is left of them: `RETIRED_KEYS` drops both keys from a config an older build wrote, so the strict schema does not report it as a newer build's settings; and the transport still continues a `pause_turn` up to `PAUSE_HOPS` times, replaying the paused content unchanged and joining the pieces into one assistant message, because any server-side tool can pause a turn. A refusal is final in every category.

### Latency

Output volume _is_ latency. Measured over this project's own call history, generation runs at 68.5 tokens/second with r=0.998 against wall-clock, so a 12,000-token reply is three minutes and a 32,000-token ceiling is a potential eight. Effort, history size and thinking depth are second-order next to how much the model writes; the brevity instruction in `ASTRO` and `hardMaxTokens` are the levers that matter, and the budget retry in `Engine.answer` is what makes a modest ceiling safe. Do not raise the ceiling to fix an empty answer -- that trade was made once and produced eight-minute turns.

Thinking tokens count as output and are generated before any visible text, so a reply that thinks for 6,000 tokens shows nothing for eighty seconds. `display: "summarized"` is what makes that visible; it does not make it shorter.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-tiers-and-routing-history.md), moved out of this doc on 2026-12-02.
