# Should deep research be remodelled around MoRSE-style DAG branching?

Source: Li, Zhang, Zhang, He, van Dijk, Ying. *MoRSE: Task-Oriented
Multi-Agent System with Mixture of Role-Subtask Experts.* arXiv:2608.09251v1,
10 Aug 2026 (Yale). Local copy: `~/Downloads/2608.09251v1.pdf`. Read in
full on 2026-11-15, 25 pages including appendices.

## Verdict

**No restructure.** Asgard's deep-research turn already executes the paper's
task graph, dynamically and without naming it. The part of MoRSE that
produces most of its measured gain (LoRA experts trained with RL) is
unavailable on API-served frontier models, and the paper's own numbers show
the graph structure alone is neutral-to-negative on strong backbones and on
held-out tasks. One component transfers cheaply and is worth taking once a
hard suite exists: a **per-node admissibility gate** on delegate results, so
a bad artifact is regenerated at the node instead of poisoning the merge.
Everything else stays as it is.

## What the paper actually is

Three stacked components. They are not separable in the headline number.

| Layer | Mechanism | Needs | Measured contribution (Qwen3-4B, held-out Test, Table 3) |
|---|---|---|---|
| 1. ToMAS | Planner emits a per-instance dependency DAG of (role, subtask) nodes, roles = {execute, merge}. Executed in topological order; a Merger node folds parent artifacts into context, an Executor produces the artifact. A rule-based verifier at every node returns an admissibility flag and a score; a failed node is regenerated locally with diagnostic feedback before anything downstream runs. Independent branches run in parallel. | A planner call, a verifier per node that can be written as rules. | SRDD: Exec +11.5%, ECI-mean +0.4%, **ECI-product −6.3%**. SciCode: **step pass −4.8%**, mean-step +1.7%, problem pass +0. |
| 2. MoLE | Rank-8 LoRA pairs on the last 8 blocks: one expert per role, four subtask experts picked top-2 by a prototype router over the subtask embedding. | **Weight access** to the serving model. | Part of the training uplift below. |
| 3. HGRPO | GRPO with two-layer credit: within-route advantage updates the experts, cross-route advantage updates the router. Proven lower variance; ablation shows MoLE under plain GRPO is fragile. | **RL training**: 4×H200, 6–12 h per epoch, verifiable step rewards. | SRDD: Exec +19%, ECI-mean +8.9%, ECI-product +34.3%. SciCode: step +42.1%, mean-step +65.4%, problem pass +10 pp. |

The training layers carry roughly three to ten times the uplift of the
structure layer on every metric, and on two of the six metrics the
structure alone is negative.

Three further facts from the paper bear directly on Asgard:

- **The graph hurts as the base gets stronger.** On Gemma-4-31B (their
  largest backbone) the untrained framework falls *below* the single agent
  on the held-out split: SRDD Exec 93.67 vs 96.25; SciCode mean-step 47.25
  vs 53.02 and problem pass 15.0 vs 20.0. Their words: "prior MAS without
  task-specific adaptation can lag below the single-agent reference, and
  the gap widens on stronger backbones whose base is near-saturating."
  Asgard's smallest tier is Sonnet 5, far past a 31B open model.
- **The verifier is rule-based and domain-specific.** Compile, smoke test,
  function signature present, unit tests pass. It is what makes localized
  regeneration safe. Research has no equivalent for semantic correctness;
  only format, citation presence and verbatim-quote checks can be written
  as rules.
- **Scope.** Code generation only, backbones 4B–31B, most results single
  seed (their Limitations, Appendix C).

## Mapping onto Asgard

| MoRSE component | Asgard today | Gap |
|---|---|---|
| Planner emits a DAG | Orchestrator (Fable) writes a numbered plan in its text on the first turn and revises it as results arrive (`ASTRO`). Dependency order is realised by tool rounds: independent delegates go in one batch and run in `Promise.all`; dependent work waits for the next round. | The DAG exists only in prose. Not reusable, not audited as a structure. |
| Executor node, context = merged parent artifacts | `delegate`: fresh context holding only `task`, `input`, named `paths`, and the orchestrator's reasoning so far. Never the conversation. | None. This is the same design, arrived at for the same reason (context cost). |
| Merger node | The orchestrator reads all delegate results in its own context; large results are digested first. | Merge happens on the expensive tier. A worker-tier merge before the orchestrator reads would save Fable tokens on wide fan-outs. Minor. |
| Per-node rule verifier, blocks propagation, local regeneration | JSON schema on a delegate with exactly one correction pass. Everything else is checked at the **answer**: unfetched citations, output schema, ReAct thought-before-action. | **The real gap.** A delegate that returns an unsupported claim is only caught after the orchestrator has already built on it, and the fix is a whole-answer revision rather than a one-node rerun. |
| Parallel independent branches | `Promise.all` over a batch; `explore` works 2–4 alternatives in parallel across vendors. | None. (`explore` branches *alternatives for one decision*; ToMAS branches *independent subtasks*. Different purpose, same machinery.) |
| Depth > 1 | Depth 1 by design; workers cannot delegate. | Deliberate. The paper's DAGs are also flat (one planner, no recursive planning). |
| Role experts (LoRA) | Roles are prompts and model choices (`Settings.roles`). | Cannot close. No weights. |
| Subtask router | None. | Cannot close. |
| HGRPO | None. | Cannot close. No training signal, no training path, and the gain would have to beat Opus 5 from a 4B–31B base. |

## Decision graph

```mermaid
flowchart TD
    A[Adopt MoRSE for Asgard deep research?] --> B{Can we adapt weights of the serving models?}
    B -- "No: Fable / Opus / Sonnet are API-served" --> C[MoLE and HGRPO are out.\nThat is 70-90% of the paper's gain.]
    B -- "Only by adding a self-hosted open-weight worker" --> B2{Would a trained 4B-31B worker beat Opus 5 on research sub-tasks?}
    B2 -- "No evidence it would; paper's gains are relative to its own weak base" --> C
    C --> D{Is the base model near saturation on the task class?}
    D -- "Yes: quick tier 35/35 on both suites, deep = quick at 7x, mesh = quick at 12x" --> E[Paper's own result: structure alone is\nneutral-to-negative here.\nDo not restructure.]
    D -- "Unknown for hard tasks: no suite the quick tier fails" --> F[Build the hard suite first.\nThen classify the failures.]
    F --> G{What kind of failure dominates?}
    G -- "Error compounding: a delegate's bad artifact poisoned the merge" --> H[ADOPT: per-node admissibility gate.\nRule checks at the delegate boundary,\none local regeneration.\nCheap, deterministic, measurable.]
    G -- "Wrong plan or missing facet" --> I[REJECT: a materialised DAG does not\nfix planner judgement. The paper fixes\nthis only through training.]
    G -- "Orchestrator context overflow on wide fan-outs" --> J[ADOPT (small): worker-tier merge\nbefore the orchestrator reads.]
    G -- "Sequential reasoning the quick tier gets wrong" --> K[Already handled: escalate / deep tier.\nNot a graph problem.]
    H --> L{Can the node check be written as a rule?}
    L -- "Citation fetched, quote verbatim in page, schema valid" --> M[Ship it behind the hard-suite number.]
    L -- "Needs semantic judgement" --> N[Do not add an LLM judge per node:\ncost per node, and judge reliability is\nthe weakest link in the literature.]
    E --> O[Record the paper. Revisit if a tier\nbecomes open-weight or a suite shows\ncompounding errors.]
```

Plain-text form of the same graph, for a terminal:

```
Adopt MoRSE?
 |
 +- Can we adapt the serving models' weights?
 |    NO (API-served) -------------------------------> MoLE + HGRPO out (70-90% of the gain)
 |    only via self-hosted open worker -> would it beat Opus 5? no evidence -> same
 |
 +- Is the base near saturation on the task class?
 |    YES (35/35 quick; deep = quick at 7x; mesh at 12x) --> structure alone <= 0 here. DO NOT RESTRUCTURE.
 |    UNKNOWN on hard tasks --------------------------> build the hard suite, then:
 |         +- compounding errors across delegates ---> ADOPT per-node admissibility gate
 |         |      can it be a rule? (citation fetched, quote verbatim, schema) -> ship behind the number
 |         |      needs semantic judgement -----------> no per-node LLM judge
 |         +- wrong plan / missing facet ------------> REJECT: DAG does not fix judgement
 |         +- orchestrator context overflow ---------> ADOPT small: worker-tier merge first
 |         +- sequential reasoning wrong ------------> already handled by escalate / deep
 |
 +- Record. Revisit on: open-weight tier, or measured compounding failures.
```

## What "model deep research around this branching" would cost

Taking ToMAS literally for a four-delegate comparison turn:

| Addition | Calls | Who pays | Pays off only if |
|---|---|---|---|
| Planner emits a DAG as structured output | +1 Fable call before any work | deep tier | the explicit graph changes what gets delegated. Today the same model writes the same plan in prose for free as part of its first turn. |
| Merge node per multi-parent subtask | +1–2 worker calls | worker tier | the orchestrator would otherwise overflow or spend Fable tokens re-reading. |
| Verifier per node | +0 calls when rules pass; +1 worker regeneration on failure | worker tier | delegates actually return inadmissible artifacts. Unmeasured. |

Net: 15–30% more tokens on a research turn, all of it on the structure the
paper measured as the weak layer. It is not a bad design; it is a design
whose benefit has not been shown at this model strength, and whose cost is
certain.

## What would flip the verdict

1. A hard suite where the quick tier fails and the failure traces to a
   delegate's artifact that was wrong on entry and never caught. That
   justifies the admissibility gate immediately.
2. An open-weight tier in Asgard with a training path and a verifiable
   reward. Then MoLE/HGRPO is on the table, and the question becomes whether
   a trained small worker beats Opus on narrow, repeated sub-task types
   (extraction, filtering, schema-bound summarising). Plausible for those;
   not for judgement.
3. Evidence from the paper's authors or a replication on frontier-class
   backbones showing the structure-only variant stays positive. The paper's
   trend across its three backbones points the other way.

## Relation to what is already recorded

AGENTS.md ("What the top benchmarked harnesses converge on") already holds
the two findings this paper is consistent with: multi-agent coordination
returns go negative once the single-agent baseline is strong (MiroFlow on
GAIA, Anthropic on coding), and the search layer should stay
single-orchestrator. MoRSE adds a third data point from the training side:
the way to make role-specialised agents pay is to specialise the
parameters, which is exactly the lever Asgard does not have.
