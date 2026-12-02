---
description: The principles the rules come from
covers: []
tests: n/a
live: n/a
reviewed: 2026-12-02
---
# Core beliefs

The principles behind the rules. Each one was arrived at by getting it wrong first; the design doc named beside it has the story. When two of them pull against each other in a change, say so in the plan rather than quietly choosing.

## About the repository

1. **What an agent cannot read does not exist.** A decision made in a chat, in someone's head or in an old conversation is lost to the next agent that works here. If it matters, it is written in `docs/` and committed. Plans, decisions and known debt live beside the code for the same reason.
2. **`AGENTS.md` is a map, not a manual.** It is loaded into every context, so every line in it costs every task. It points; the docs explain. One enormous instruction file crowds out the task and rots without anyone noticing.
3. **A rule that matters is enforced by a test.** Prose drifts and is skimmed. The guarantee that the sandbox denies the network is the test that tries to reach it, not the paragraph that says it does. The same goes for this knowledge base: the tests check its links, the shape of each design doc, that every test a rule names exists, and that the index, the debt tracker and the quality score match the data they are written from.
4. **Record the failure, not only the fix.** Each design doc links to a history file: the first design and why it did not hold. That is the part that stops the next agent rebuilding it. It is kept out of the doc itself so the rules and the mechanism can be read without it.

## About the harness

5. **Boundaries sit where the bytes leave, and fail closed.** Privacy is decided at the provider, per request, not at the conversation. A new call path that nobody thought about must be refused by default rather than inherit a guarantee nobody applied to it. ([privacy-boundary](privacy-boundary.md))
6. **Nobody at the keyboard means no.** Consent is one seam with one dialog whose default is refusal. An unattended loop, a headless caller and a reviewer model cannot approve anything. ([consent-and-spend](consent-and-spend.md), [headless](headless.md))
7. **An exit code is worth more than an opinion.** A second model reviewing the first has no ground truth; a command that ran does. Where a claim can be settled by running something, run it, and let only a failure cost a revision. ([reasoning-loop](reasoning-loop.md))
8. **Do with code what does not need a model.** Clearing stale results, extracting what a conversation touched, copying the user's own literals, scoring how hard a turn pressed on its window: all deterministic, all free, all the same bytes every time. A model is asked only for what code cannot do. ([context-and-caching](context-and-caching.md))
9. **Never paraphrase the user.** Their requests are copied by the engine, never summarised by a model, because the next turn would be answering the paraphrase.
10. **No silent downgrade.** A weaker model answering in place of the one asked for, or a setting quietly reinterpreted by a build that does not understand it, is a wrong result nobody can see. Say what happened and stop. ([free-pool](free-pool.md))
11. **State the weakness.** The sandbox is not a container; a worktree is source isolation, not OS isolation; an unpriced provider is not a free one. Each is written down in those words where the feature is described, because a guarantee that is implied gets relied on.
12. **Capabilities only narrow.** A switch that is off removes the tool from the request. A subagent never holds something the orchestrator does not, and the orchestrator never holds something the user has not seen in Settings. ([subagents-and-research](subagents-and-research.md))
13. **Stay inside each provider's terms.** No keyless scraping past a CAPTCHA, no stacking accounts to multiply a free allowance, no driving a consumer chat site as an API. A capability that only works by breaking someone's terms breaks without notice and is not built.
14. **A change is a guess until it is measured**, between two configurations, on the same tasks, on the same day, with the grading contract kept out of the prompt. Report categories separately. ([measuring](measuring.md))
15. **The eval comes before the climb, and a test can lie.** A model raises whatever number it is given, so designing the measurement is the most important step of any optimisation and is done, and attacked, before the first change. The number has to reflect the final state, sit out of reach of the code it scores, and be checked against a measure the climb never sees. ([scored-work](scored-work.md), [the method](../references/hill-climbing.md))
15. **Output volume is latency.** The levers that matter are how much the model writes and how often it is called, not how clever the routing is. ([tiers-and-routing](tiers-and-routing.md))
