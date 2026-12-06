---
description: ReAct check, capability switches, auto-loop, reviewer checks
covers: [src/main/engine.ts, src/main/context.ts]
tests: yes
live: 2026-12-02 observations predate the 2026-12-04 loop changes; current behavior not verified live
reviewed: 2026-12-04
---
# The reasoning loop and its checks

Code: src/main/engine.ts (`answer`, `run`, `loopHints`, `verify`), src/main/context.ts (`readOnlyCheck`).

## Rules

- An action that arrives with no thought after an observation is refused once per turn. Test: "an action with no thought behind it is not run".
- The first action of a turn is exempt. Test: "the first action of a turn needs no prior observation".
- A switch that is off removes its tools from the request. Test: "branching and meshing each gate their own tools".
- The auto-loop has no iteration, tool-round or spend limit of its own; the reviewer being satisfied or the user stopping it ends it. Tests: "the auto-loop has no turn limit: it runs until the reviewer is satisfied", "an answer that did not change does not end the auto-loop; the reviewer does", "the auto-loop is not stopped by the spend ceilings, and never asks to pass one".
- An unreadable verdict is neither a yes nor a no: the review is asked again, and `LOOP_REVIEW_TRIES` in a row end the loop unsatisfied. Tests: "an unreadable completeness verdict is asked for again, and three in a row end the loop unsatisfied", "one unreadable verdict does not end the loop: the next review decides".
- A reviewer's check may only look: nothing that writes, installs, deletes or reaches the network. Test: "only commands that look are accepted as reviewer checks".
- A check that passes costs no revision, and one that fails buys exactly one. Tests: "a reviewer's check is run by the harness and a pass costs no revision", "a reviewer's check that fails buys exactly one revision".
- An answer that claims success is held to the commands the turn ran: see the done-gate in [scored work](scored-work.md). Test: "success claimed after a change that was then checked passes with no extra call".
- A failure that survives three different changes forces one reply with no tools; three runs of one unchanged state do not. Test: "three runs of one unchanged failure are a repeat, not a reason to step back".
- A review that cannot be read is not a finding: the answer stands, marked as not reviewed, and no revision is spent. Test: "a review that cannot be read is not a finding: the answer stands, is marked as not reviewed, and no revision is spent".
- No checks are offered on a turn that ran nothing. Test: "a turn that ran nothing is reviewed as before, with no checks offered".

## How it works

### Grounded reasoning (ReAct)

The tool loop follows ReAct (arXiv:2210.03629): language is part of the action space, so a thought is an action that changes nothing in the world but composes what is known into the next step. Without it the loop is act-only, which is where the paper finds goals stop being decomposed and the model loses track of what it already learned; thinking blocks do not count, because they are model-private, stripped before storage and never checkable.

`Engine.answer` therefore refuses one action per turn that arrives with no text after a prior observation: the tools are not run and the observation returned is `THOUGHT_REQUIRED`. The limit of one correction per turn is deliberate — repeating it would spend money arguing rather than working. The first action of a turn is exempt, since there is no observation to ground it in. The externalised thoughts stay in the transcript, which is what makes a trajectory auditable afterwards.

### Capability switches

Deep research, branching and meshing are three separate switches, and `Engine.answer` gates the tool list on all three: deep research alone offers `delegate`, branching adds `explore` and `experiment`, meshing adds `council`. A switch that is off is not merely discouraged in the prompt — the tool is absent from the request, and calling it by name is refused with the reason. The switches only ever narrow.

Auto-loop keeps going without being asked: after each answer an independent reviewer (`SATISFACTION`, on another vendor where one exists) decides whether the original request is met, and the gaps become the next turn, stamped `auto` so the transcript shows who wrote it. It has no configured iteration, tool-round, call-count, or spend cap. It stops when the reviewer confirms the request is met or the user cancels.

An unreadable verdict, or a review call that fails, is not a verdict: the review is asked again without writing another answer, since nothing judged the last one. Three in a row (`LOOP_REVIEW_TRIES`) end the loop as not satisfied and say why. With every other ceiling gone that is the one case that has to end by itself: a reviewer that cannot answer can never be satisfied, and the loop would otherwise spend until someone noticed. The abort check sits _after_ the event announcing the next pass, since that announcement is the user's cue to stop.

Do not add a path that skips these.

### Reviewer checks

On a high-stakes turn that ran commands, the reviewer is shown them (`commands`: each with its exit code and the end of its output) and may name up to three things the evidence does not show, each with one command that settles it. The harness runs those itself through `runCommand`, so every consent gate applies unchanged (folder trust, and the always-ask after a web read). A check that passes costs no model call; only one that fails buys the revision.

`readOnlyCheck` decides what may run: it is an allow-shape, not a blocklist -- anything that writes, installs, deletes, changes git history, reaches the network, substitutes commands or pipes into a shell is refused and the claim is recorded as not verified. The reviewer is another model, possibly on another vendor, and its text is not the user's instruction. Checks are offered on high-stakes turns that ran commands, including auto-loop turns; checks still use normal command-consent rules.

## History

- 2026-12-02: the first reviewed live turn got no verdict at all (the reviewer spent its 2,048 tokens thinking) and a revision was spent on it; see [scored work: history](../exec-plans/completed/2026-12-02-scored-work-history.md).
