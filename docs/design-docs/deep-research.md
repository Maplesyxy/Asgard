---
description: A Claude lead, counted batches of quick-tier researchers, the supervisor check, the citation pass, the rubric judge
covers: [src/main/engine.ts, evals/run.ts, evals/tasks-research.ts]
tests: yes
live: one research question end to end on 2026-12-02 (lead on the deep model, researchers on the quick model, sources attached)
reviewed: 2026-12-02
---
# Deep research

Code: src/main/engine.ts (`route`, `availableRoles`, `roleModel`, `saveResearchPlan`, `checkResearch`, `researchPhaseNote`, `applyCitations`), evals/run.ts (`judge`, `parseJudge`), evals/tasks-research.ts.

## Rules

- Deep research is always led by Claude on the deep tier, whatever provider is picked; with no Anthropic key the turn fails with what to do, before any call. Test: "deep research with another provider picked is still led by Claude, with that provider seated as a researcher".
- The picked provider is seated as one more researcher (`GUEST_ROLE`) for that turn only. Test: "deep research with another provider picked is still led by Claude, with that provider seated as a researcher".
- A researcher on Claude runs on the quick-tier model unless its role names a model; the lead judges what it brings back. Test: "a deep research turn runs in counted batches: the plan is kept, the lead is told to judge each result, and a third batch is refused".
- A turn may send `RESEARCH_BATCHES` batches of researchers; a further batch is refused before anything is spent on it. Test: "a deep research turn runs in counted batches: the plan is kept, the lead is told to judge each result, and a third batch is refused".
- The plan is saved by code, not by a call: the lead's words before its first batch and the briefs it sent, at the session's `research-plan` node. Test: "a deep research turn runs in counted batches: the plan is kept, the lead is told to judge each result, and a third batch is refused".
- Every researcher's result reaches the lead with a `checked` line written by code: pages opened, addresses cited, addresses cited but never opened, and whether the result is thin. Test: "the check on a researcher's result counts what it opened and names what it cites without opening".
- The citation pass may add markers and a Sources section and nothing else; `applyCitations` sets it aside if a word of the answer changed, a listed source was not read, or nothing was marked. Test: "a citation pass that rewords the answer, lists a page nobody read, or marks nothing is set aside".
- The rubric judge is reported beside the mechanical pass rate, never instead of it; a malformed judge reply is no score, not a zero. Test: "the rubric judge's reply is a score only when it is well formed, and a judged run reports its mean beside the pass rate".

## How it works

The shape is Anthropic's research system (a lead that plans, parallel subagents with their own context, a gap check, a citation agent), with the parts Asgard already had kept: researchers' full output goes to a sidechain node and only a pointer comes back, briefs have four parts, searches start wide, and a citation nobody fetched fails a mechanical check.

A turn with Deep research on:

1. `route` sends it to Claude on the deep tier. If the user picked another provider, that provider becomes the `guest` researcher.
2. The lead writes its plan in its text and sends a batch of researchers in one reply. The harness counts the batch and saves the plan.
3. Researchers run concurrently on the quick model, each in a fresh context with web search, page fetch and read-only memory.
4. Each result comes back with its `checked` line. After the tool results the lead is told (`researchPhaseNote`) that it is the supervisor: judge each result, name the gaps, and send one more batch for the gaps only, or answer.
5. After the second batch the lead is told there is no third. A third is refused.
6. The lead writes the answer. The deterministic checks run as on any turn, including the check that every cited address was fetched.
7. If pages were read, a quick-tier call (`CITATION_AGENT`) attaches a marker to each claim a page supports and lists the sources. Code checks it changed nothing else.

A lead that answers a simple question itself, with no researchers, is unchanged: none of steps 2 to 5 happen and no plan is saved.

## What it costs, and what is not known

A batch of researchers is where the tokens go; moving them from the worker model to the quick model is the saving. The citation pass adds one quick-tier call to any research answer that read pages. The supervisor note adds a paragraph to the lead's context after each batch.

It has been run live once and not measured. On 2026-12-02 one question from the research suite ran on both configurations, one run each:

| Configuration | Judge | Cost | Time | What happened |
| --- | --- | --- | --- | --- |
| quick | 0.94 | $0.39 | 73 s | The quick model fetched two pages itself |
| deep research | 0.92 | $0.53 | 81 s | The lead fetched the same two pages itself, sent no researchers, and the citation pass marked the answer |

One sample each shows no difference, and the batch path (researchers, the `checked` line, the supervisor note, the refused third batch) did not run at all: the lead judged the question small enough to do alone, which is what the effort-scaling rule says to do. Two more deep runs were stopped after nine minutes with no trace of where they stood; `--trace` was added to the eval afterwards. No search key is stored, so a researcher could only have fetched addresses it already knew.

The earlier evals found the deep tier matching the quick tier at seven times the cost on suites that do not need research. The research suite (`npm run eval -- --suite=research --live --trace`, four questions, judged by rubric, needs a search key) is where this either shows a gain or does not.

## History

- 2026-12-02: built, at the user's request. See [subagents-and-research](subagents-and-research.md) for the researcher role, briefs and citation check this builds on.
