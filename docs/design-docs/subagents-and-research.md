---
description: Roles, delegation, councils, best-first branching, experiments, research workers, citations
covers: [src/main/engine.ts]
tests: yes
live: not recorded; best-first branching: never
reviewed: 2026-12-02
---
# Subagents, councils and research workers

Code: src/main/engine.ts (`delegateTask`, `council`, `consult`, `explore`, `experiment`, `ideate`), docs/morse-branching-decision.md.

## Rules

- A role is offered only when its provider has a key and a model. Test: "an unconfigured provider's role is never offered".
- A subagent may read memory but never write, delegate or convene. Test: "a read-capable role may read memory but never write it".
- A subagent's full output goes to a sidechain node, and only the result and the path come back. Test: "a subagent's full output is written to a sidechain node".
- Delegation is capped per turn and unavailable to the quick tier. Tests: "delegation is capped per turn and the cap is reported to the model", "delegation is unavailable to the quick tier".
- An experiment that cannot discriminate, or lacks a prediction per hypothesis, is refused before any spend. Tests: "an experiment that cannot discriminate is refused before it runs", "an experiment without a prediction for every hypothesis is refused".
- A probe runs only when execution was passed in, and an unmeasured step says so. Test: "the execution gate fails closed, and the experiment says it measured nothing".
- A council seats one vendor at a time, and a single-vendor council says so. Tests: "a council seats one vendor at a time before doubling up", "a single-vendor council says so rather than reading consensus into it".
- Consult never seats a second Claude. Test: "consult refuses rather than seating a second Claude".
- Explore refuses two phrasings of one idea, and checks the delegation limit before spending. Tests: "explore refuses to branch on approaches that are one idea", "explore with depth works refinements through real delegates and refuses before spending when the limit has no room".
- An address nobody fetched fails the citation check. Test: "a citation nobody fetched fails the deterministic check and the answer is revised".

## How it works

### Subagents

Roles are data, not code: `Settings.roles` holds named subagents (`id`, `name`, `purpose`, `provider`, `model`, `effort`, `context`, `tools`, `maxTokens`, `council`) and all of it is editable in the interface. `Engine.availableRoles` is the single gate, and it is deny-first: a role needs a stored key and a resolvable model, and a chat the user locked drops every role whose provider is not in `PRIVATE_SAFE`.

In an unlocked chat every role is available and the boundary is enforced per request, so `delegateTask` refuses to hand a private path to a role outside `PRIVATE_SAFE` -- a check that was unnecessary while the lock dropped the role first, and is load-bearing now that it does not. The delegate tool is rebuilt each turn so its role enum offers exactly what is available — an unavailable role is never named to the model.

Context modes follow the subagent literature: `isolated` gives a fresh window holding only the task, the supplied material and the memory nodes the orchestrator named; `brief` adds the session summary for continuation work. Neither ever receives the raw transcript. A subagent's full output is written to a sidechain node under `/sessions/<date>/<id>/subagents/`, and only the result plus that path is handed back, so a subagent can never inflate the orchestrator's context.

Permissions are capability-scoped and may only narrow: `tools: "none"` is a pure text worker and `tools: "read"` grants the read-only memory tools (`READ_TOOLS`) through a bounded four-round loop. Any other tool name inside a subagent is refused. No role may write, move, archive, propose, delegate or convene — a subagent never holds a capability the orchestrator does not, and never one the user has not seen in Settings.

`experiment` is the evidence primitive, and most of its value is in what it refuses. Expected information gain is only defined against competing hypotheses with priors, so it will not run without them; it will not run when every hypothesis predicts the same outcome, because that experiment cannot discriminate however interesting it looks; and it will not run until every hypothesis has a prediction, written before the result exists. Those refusals happen before any provider call. The outcome is checked by a verifier on another vendor, whose confidence caps how far one experiment may move belief (`Engine.updatePosteriors` keeps a contradicted hypothesis off zero — one experiment is not proof).

Each step is written to `/research/<topic>/step-NN` with its pre-registration intact so the node can be audited, and `/research/<topic>/report` is ranked by belief moved rather than chronology, because the experiments that changed nothing are the ones worth skipping on a re-read.

An experiment may carry a `probe`: a command run in the executor's sandbox whose exit code and output become the evidence. It runs **before** the worker is asked anything, so the worker is interpreting a measurement it could not influence rather than predicting one, and the same measurement goes to the verifier, which is told to treat it as ground truth and to flag any part of the report that contradicts it. The incentive to write a probe is in the arithmetic, not in the prompt: an unmeasured experiment is capped at confidence 0.6 and a measured one at 0.95, so an ungrounded step moves belief visibly less.

`grounded` is stored on every node and `unmeasured` is counted in the report, because a tree of twelve unmeasured steps is a tree of opinions and `critique_search` should be able to see that at a glance. Gating fails closed in two places: `Engine.experiment` executes nothing unless its caller passes `{execution: true}` — the default is no execution, so a forgotten setting cannot open the sandbox — and `experimentTool(canProbe)` removes the `probe` field from the advertised schema when the sandbox cannot run one, so the model is never offered a measurement the harness will refuse.

A probe in a turn that has already fetched a page hits the same `run-after-web` approval as `run`, and a decline downgrades the experiment to unmeasured rather than failing it.

Meshing happens at the ideation layer, not the search layer. `ideate` has every council-capable model write candidates at once and in isolation, then merges near-duplicates with `Engine.distinct` — word-overlap after stopword removal and light suffix stripping, deliberately mechanical because it is cheap, deterministic and needs no judgement. Agreement is recorded rather than collapsed: an idea two vendors reached separately is better evidenced than one only a single model proposed, and that is lost if you keep one copy and discard the provenance.

The search layer itself stays single-orchestrator — a committee choosing the next experiment converges badly — but `critique_search` hands the whole tree to a subagent to say which steps were wasted and what was never tried.

`explore` plans before it branches: approaches are de-duplicated first, two phrasings of one idea are refused rather than branched, and the survivors are spread across different models, because one model working every branch tends to make them rhyme.

`explore` is the branching primitive: two to four approaches to one decision, each worked out by an isolated subagent against the same scoring schema (`BRANCH_SCHEMA`), handed back side by side for the orchestrator to commit. `Store.forkSession` is its user-facing counterpart, copying a thread up to one message into a new chat so a direction can be tried without losing the original.

Each worked branch also returns up to two refinements of itself (`BRANCH_SCHEMA_DEEP`). The first level is worked whole and in parallel, because nothing ranks the approaches yet. Below it the queue is ordered by the parent's score, `BRANCH_BEAM` refinements are worked at a time, and a refinement whose parent trails the best score so far by more than `BRANCH_MARGIN` is dropped unworked. A refinement that restates a branch already seen is dropped by the same `Engine.distinct` test that merges the opening approaches.

The search stops at its branch budget (`maxBranches`, by default the approaches plus two per extra level, and never more than the turn's delegation limit has room for) and the result lists every branch it did not work and why. Depth 1 is unchanged, down to the request each worker receives.

The score is each worker's own confidence. That is a weak thing to steer a search by: it is not a measurement, and two models do not mean the same thing by 0.8. The result says so, and the full tree it prunes against was never run, so "fewest branches" is true of the count and unproven of the quality. Where the conversation has an objective, `measure` replaces the confidence with a measured score: each branch is built and scored by the harness (see [scored work](scored-work.md)). The best-first search below the first level still steers by confidence.

An independent review prefers a verifier on a _different vendor_ from the one that wrote the answer (`Engine.pickVerifier`); a model reviewing its own output agrees with itself far too readily.

A council is cross-vendor by construction: `Engine.diverseSeats` fills `councilSeats` one provider at a time, so a second Claude seat never displaces ChatGPT, Gemini or DeepSeek. When only one vendor ends up seated -- nothing else is configured, or the user locked the chat -- the result carries `singleVendor` and a note saying so (and, for a lock, that unlocking will seat the others), because agreement between two instances of one model is much weaker evidence than agreement across vendors and the orchestrator must not read consensus into it.

A council puts two or more roles on the same question: every participant writes its position in isolation first (so nobody is anchored), then reads the others' notes verbatim and revises, and the orchestrator draws the conclusion from the exchange. Notes are schema-capped on purpose — the exchange has to stay small enough to paste into the orchestrator's context whole. Rounds are `councilRounds`; a council of fewer than two available roles seats the orchestrator itself rather than failing. Cross-model reasoning is exchanged as these explicit notes, never as provider thinking blocks: those are model-bound, unshareable and never persisted.

`consult` is the one cross-vendor move that is not behind a switch. `council` is multi-round across every seat and costs accordingly, which is why it sits behind deep research and meshing; but most turns are neither trivial nor contested, and in that middle one independent framing changes the answer. `CONSULT` is offered on every Claude turn where another vendor is reachable and the user has not locked the chat: one seat per vendor, one round, no exchange between participants, and nothing spent until the orchestrator calls it.

The tool description and the system prompt both put the decision on the orchestrator -- ask when the turn is a judgement call the user will act on, skip it for lookups -- because a classifier call before every turn costs latency on exactly the simple questions it would clear. A second Claude seat is refused rather than filled: agreement between two instances of one model is what the single-vendor council warning already exists to discount. Views come back as views, never a verdict, and the orchestrator is required to say where it diverged and what it discarded, because a dissent silently dropped is worse than one never sought.

Deep research adds the `DELEGATE` tool. The orchestrator hands one self-contained sub-task to the worker tier, which runs with the `WORKER` prompt in a fresh context holding only the instruction, the inline material and the memory nodes it named — never the conversation, which is where the saving comes from. Workers get no tools unless their role says `read` or `research` (see Research workers) and cannot delegate (depth 1, no recursion); `delegationLimit` caps sub-tasks per turn and the model is told when it hits the cap. Several `delegate` calls in one assistant turn run concurrently through `Promise.all`.

A sub-task may carry a JSON Schema, which is enforced with exactly one correction pass before the result is handed back. Because every tier is Anthropic, delegation keeps working in full inside a locked chat.

Haiku 4.5 predates adaptive thinking and rejects `output_config.effort`: `takesAdaptiveThinking` in `providers.ts` drops both for that model. Keep that check if the worker model changes. Claude requests use adaptive thinking with `display: "summarized"` and `output_config.effort`; `budget_tokens` is rejected by current models, so never reintroduce it. Thinking is drawn from the same output budget as the answer, so the ceiling must stay generous: `hardMaxTokens` defaults to 12000 (32000 was retired: it turned thinking-heavy turns into eight-minute ones) and `Engine.answer` raises the budget once and retries when a reply comes back empty at `stop_reason: max_tokens`. Keep that guard — a small ceiling silently produces empty answers.

`SettingsStore.get()` merges `DEFAULT_SETTINGS` over a stored config so a config written by an older build keeps working, and moves values still equal to a retired default (`RETIRED_DEFAULTS`, `RETIRED_ANTHROPIC_MODELS`) forward while leaving anything the user chose alone.

### Research workers, loop hints and citations

Subagents that read the web themselves. Anthropic's research subagents search; every open deep-research harness gives its workers search and fetch; Asgard's workers had no tools at all. A role with `tools: "research"` (the shipped `researcher`, backfilled into older configs through `ADDED_ROLES`) gets `web_search`, `fetch_url` and the read-only memory tools in a loop of `RESEARCH_ROUNDS`, with its tool calls run concurrently, the `RESEARCH_BRIEF` (start wide then narrow, open a page before stating a fact, return claims with URL and verbatim quote, stay under ~1500 words) and a one-round warning before the loop closes.

The same gate as the orchestrator's own web tools applies: web access on and no private memory in play on the turn, otherwise the role keeps its memory tools and is told why. Pages a delegate reads are handed back (`fetched`), so the turn is `webRead` as if the orchestrator had fetched them.

`ASTRO` carries Anthropic's effort-scaling rules (one fact: do it yourself in 3-10 calls; a comparison: 2-4 researchers at 10-15 calls each; broad questions: more, with divided facets) and the four-part brief (objective, output format, sources, boundary), and tells the model that sequential work is not delegated: MiroFlow measured multi-agent helping on BrowseComp and hurting on GAIA, and Anthropic says the same of coding.

Its task graph -- planner emits a dependency DAG, executors run in fresh contexts holding merged upstream artifacts, independent nodes in parallel -- is what `delegate` plus batched tool rounds already does without naming it; the paper's gain comes mostly from LoRA experts trained with RL, which needs weight access, and its own ablation puts the structure alone at neutral-to-negative on its strongest backbone and on held-out tasks. The one part that transfers is a rule-based admissibility check at each delegate's result with one local regeneration, so a bad artifact is caught at the node rather than in a whole-answer revision.

That waits on a suite where the quick tier fails for that reason.

Loop hints without inference. `Engine.loopHints` appends a `<system-reminder>` text block after the tool results (append-only, so the cached prefix and thinking binding hold) when the same call with the same arguments runs a third time, when the same error comes back a third time, and at the half-way and four-fifths marks of `toolRounds` with the spend so far against `turnBudget`. At most three corrective hints a turn; the budget notices are not capped. This is the middleware every Terminal-Bench leader runs (AHE's repeat-detector, OpenDev's doom-loop check, Lemon's time phases) reduced to what needs no model.

Citations are checked mechanically. `unfetchedCitations` lists every address in an answer that nothing in the conversation fetched (direct, script or delegate: `Engine.noteSource` records them per session) and that neither the user nor the memory in context supplied. On a session with web access that is a failed deterministic check, so the answer is revised like a schema failure: a model with search results in front of it cites the snippet's address without opening the page, and a snippet is not a source.

The high-stakes reviewer is also handed this turn's sources (`Engine.sourcesForReview`, deduplicated, 12 at most, digests capped) and told that a claim no supplied source supports is an issue -- NIS-Agent's isolated validation step, which was its largest measured gain.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-subagents-and-research-history.md), moved out of this doc on 2026-12-02.
