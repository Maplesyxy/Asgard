# Quality score

A grade for each product domain and each architectural layer, with the evidence behind it and the gap that holds it down. The point is to see at a glance where the next hour is best spent, and to watch the grades move.

The grades, their evidence and the trend are data in [quality.json](quality.json); the three tables below are written from it by `npm run docs`. Change the data, then run it.

## How a grade is given

The grade is mechanical, so two people (or two agents) reading the same evidence give the same letter.

| Grade | Means |
| --- | --- |
| **A** | Asserted by tests, exercised live with a recorded date, and no open item against it in the [tech-debt tracker](exec-plans/tech-debt-tracker.md). |
| **B** | Asserted by tests and either exercised live in part, or exercised live with open debt. |
| **C** | Asserted by tests only. Never run against the real thing, or no run was recorded. |
| **D** | Little or no test coverage. Known to work only because someone looked. |

"Test titles" below is a count of `test(...)` titles in `tests/` matching the domain's vocabulary on the date given. It is a rough size, not a coverage measure.

## Product domains

Assessed 2026-12-01, from reading the code, the tests and the execution plans. This is a first pass by the agent that restructured the docs, not an audit.

<!-- generated:start domains: `npm run docs` writes this table from docs/quality.json. Edit the data, not the table. -->
| Domain | Grade | Evidence | What holds it down |
| --- | --- | --- | --- |
| Privacy boundary | **B** | ~23 test titles; security audit 2026-10-30 closed the holes it found and added tests naming each; on 2026-12-02 a non-Claude model on a real turn was given one private and one ordinary pinned note, answered from the ordinary one and said the other was withheld | The `web-private` prompt has never been raised by a real turn (tracked) |
| Consent and spend | **B** | ~16 test titles; holds and per-call ceilings tested | Non-Anthropic providers ship unpriced, so the ceilings cannot bind them (tracked) |
| Execution sandbox | **B** | ~22 test titles, including ones that run real commands against the real sandbox and assert on exit codes | Allow-by-default profile, weaker than a container, by necessity on macOS (stated in the doc) |
| Web fetch and search | **B** | ~27 test titles; every redirect hop and special-use range tested; each hop now connects to the address that was validated, so a name cannot answer differently the second time (2026-12-02), and that fetcher was run against four public sites and two refused addresses the same day | Search has no recorded live run; the fetcher has not been called from a turn in the app since it was rewritten |
| Browserbase fetcher | **C** | 4 test titles | Never called live; redirect validation waits on the live 3xx contract (tracked) |
| Tiers and routing | **B** | ~12 test titles; live evals 2026-10-30 and 2026-10-31 (23 tasks x 3 runs) | The eval suites are small and mostly substring-graded (tracked) |
| Free pool | **B** | 14 tests against stand-in endpoints (ranking, floors, failover, cooldowns, sticky sessions); the keyless gateway has carried real turns with tool calls (2026-12-01 in the installed app, 2026-12-02 on scratch profiles) and the Settings card is asserted by the interface run | No keyed provider has been called; their model ids are another project's list from 2026-11-23 (tracked) |
| Reasoning loop and checks | **B** | ReAct check, loop hints, auto-loop stops, reviewer checks, the done-gate and the unreadable-review rule all tested; on 2026-12-02 a high-stakes Claude turn that ran commands was reviewed and its revision withdrew two unsupported figures, and the done-gate sent an answer back on a real turn | Whether a reviewer-named command ran was not recorded; the step back has never fired on a real turn; the ReAct check accepts any text over two characters (tracked) |
| Subagents, councils, research | **B** | ~17 delegation and ~10 council test titles; hand-over tested; on 2026-12-02 a delegated worker ran on eight real turns (the audit's cheater, on another model than the lead), its files written and scored by the harness | Councils, measured branches and deep research batches have never run for real; information-gain and posterior heuristics are cruder than their names (tracked) |
| Context, caching, compaction | **B** | ~21 test titles; cache rate observed in live evals | Stepped clearing and digest compaction are new and tested only; server-side context editing is still the open item (tracked) |
| Skills | **B** | 14 test titles, now including a private skill withheld from another provider and the shipped hill-climbing reference staying importable; on 2026-12-02 real turns opened that skill with `tree_read` and followed it (objective, protected scorer, held-out measure, audit) on five of eight ladder runs | Seen in the eval's store, not yet in the installed app's own; one skill |
| Skill graph | **B** | 5 test titles with a stub runner; on 2026-12-02 `query` ran through the real executor and sandbox (which found and fixed a model-cache failure), a model called it on a real turn in the built app, and the map window opened in the interface run | `add_repo`, `curate` and `build_graph` have never run through the executor (tracked) |
| Script tool | **B** | 7 test titles; one real turn on 2026-12-02 computed the right answer in the sandbox | That turn was on a weak free model, which needed four attempts at the arguments; no run on a Claude turn |
| Self-improvement | **B** | ~11 test titles, including trial and rollback on a real temporary git repository; three gaps were worked, checked, reviewed and applied by the installed app on its own on 2026-12-01 and 2026-12-02 | The coding agent runs with the user's permissions, not in an OS sandbox; a build that cannot start is not caught; doc gardening and its pull requests have never run for real (all tracked) |
| Headless | **B** | 4 tests; health, token, Origin refusal and exit-on-parent-death probed live 2026-12-01; two real turns sent through it 2026-12-02, one of them a command correctly refused | Nothing consumes it yet (tracked) |
| Measuring (evals) | **B** | 3 test titles for the grader; live runs 2026-10-30/31; a rubric judge and research suite; and since 2026-12-02 a climb suite graded on inputs the task never showed, with isolated scorers, run live on both tiers, where it separated the tiers on one task and failed a fitted answer | The climb suite is seven small tasks, one run each, so a difference between configurations is an anecdote; the first suite is at the ceiling (tracked) |
| Packaging | **B** | `npm run dist` produced `Asgard-2026.12.1-arm64.dmg` on 2026-12-01; smoke boot passes | Unsigned and not notarized; no check that an installed build is not older than the data it opens beyond the message added 2026-12-01 |
| Scored work | **B** | ~45 test titles (checkpoints on real git, attempts, the done-gate, protected scorers, held-out measures and the audit end to end with real commands); on 2026-12-02 real turns on both tiers set objectives with protected scorers and held-out measures, attacked their evals, recorded attempts and restored, and were graded on unseen inputs (quick 6/7, deep 3/3 on the ladder tasks) | Measured branches and the step back have never run on a real turn; the audit cannot tell a trick from a cheap honest gain; the done-gate reads a claim by matching words (tracked) |
| Notifications | **C** | 11 test titles: what is sent, what is masked, the limits, the `notify` tool and the two engine events, with the desktop and the network call stood in | Never sent for real: no notification has been seen on a desktop or a phone from a real turn |
| Scheduled work | **C** | 10 test titles: cron and due times, the check's verdict, the prompt, a due run, skips with real commands, the approval tied to its folder, the spend ceiling, a busy chat, and a background process ending | Never fired in the built app: the timer in `index.ts` and a check under `sandbox-exec` are untested, and there is no interface for the list |
<!-- generated:end domains -->

## Architectural layers

<!-- generated:start layers: `npm run docs` writes this table from docs/quality.json. Edit the data, not the table. -->
| Layer | Grade | Evidence | What holds it down |
| --- | --- | --- | --- |
| `src/shared` (schemas, types) | **B** | Every IPC argument and every setting passes through these schemas; migrations tested in both directions | Strict settings schema makes an older build unable to read a newer config (now a clear message, still a stop) |
| `src/main/store.ts` | **B** | Real in-memory SQLite in every test; a database built from the first build's own statements opens, keeps its rows and gains the later tables and columns | The one real migration (`summary_stale`, 2026-12-02) has not been run on a copy of the real data file; nothing reads that flag yet (tracked) |
| `src/main/engine.ts` | **B** | The bulk of the 284 tests | 5,200 lines in one file; a turn's tool events are not stored, so a trajectory cannot be replayed after the fact (tracked) |
| `src/main/providers.ts`, `pool.ts` | **B** | Transport tests through an injected `fetch`; pool logic is pure and tested alone | Anthropic SDK is 0.78, a major version behind (tracked) |
| `src/main/index.ts` (IPC, window, consent dialog) | **B** | The sender and argument guard is its own module with 6 tests; the interface run sends bad arguments through the real handlers and sees them refused; the consent dialog's contents were recorded from real turns on 2026-12-02 | The window, the consent dialog itself and the save and pop-out handlers are exercised only by running the app; nobody has looked at the three-button dialog (tracked) |
| `src/preload` | **B** | The interface run asserts the bridge is exactly the methods the `API` type declares and that no Node global reaches the page | Asserted only by `npm run test:ui`, which is not part of `npm test` |
| `src/renderer` | **B** | `npm run test:ui`: 25 checks in the built app on a scratch profile (the bridge, Settings and its save, a seeded conversation, the strain note, the side panel, and since 2026-12-02 the memory browser, the usage page and the dark theme) | Not part of `npm test`; no streamed reply, no native dialog, no attachments; it asserts on class names |
<!-- generated:end layers -->

## Trend

<!-- generated:start trend: `npm run docs` writes this table from docs/quality.json. Edit the data, not the table. -->
| Date | Change |
| --- | --- |
| 2026-12-08 | Scheduled work added at C: turns that start by themselves, with a check before any model; tested with scripted transports, never fired for real. |
| 2026-12-05 | Notifications added at C: desktop, and a phone through an ntfy topic the user sets; tested, never sent for real. |
| 2026-12-02 | First live runs of scored work. Five domains C to B: Scored work, Measuring, Skills, Reasoning loop, Subagents. The runs found two real faults in old code (a bookkeeping field sent to the provider that failed every long Claude turn; an unreadable review that cost a revision) and one in the new eval tasks (scorers that imported the code under test), all fixed with tests. The eval now comes first: protected scorers, a held-out measure and an attack on the eval, with the method installed as a skill. Browserbase stays C: it needs a key nobody has stored. |
| 2026-12-02 | Scored work added for hill climbing: objectives and attempts as SQLite rows, shadow-git checkpoints with restore, a rendered record in place of raw attempt rounds, a done-gate on claims of success and a forced step back on a failure that survives three changes. New domain at C: tested, never live. |
| 2026-12-02 | Deep research rebuilt after Anthropic's research system (Claude lead, quick-tier researchers in counted batches, supervisor check, citation pass); rules are recalled by subject instead of loaded into every chat; docs restructured (rules as bullets, front matter, generated index and tables, skills). No grade moved: one live research question ran, with no researchers sent. |
| 2026-12-02 | Web fetch: DNS rebinding closed by pinning each hop to its validated address, run live. Skills: 1 test to 11 and a link-following bug fixed, still C with no live use. Store: first-build databases tested. |
| 2026-12-02 | Renderer D to C, `index.ts` and preload C to B: first interface run and guard tests. Skill graph, script tool and self-improvement C to B: each exercised for real (the skill graph run found a bug, fixed the same day; so did the first declined command). Privacy boundary, free pool and headless held at B with live evidence added. Reasoning loop, subagents, Browserbase and measuring are still C: each needs a Claude turn in the installed app or a key that is not on this machine. |
| 2026-12-01 | Skill graph added (C). Execution sandbox and web held at B: the trust-once gate became a per-command prompt with `always`, and the web under private memory asks instead of refusing; both tested, neither seen in the built app yet. Renderer: new-chat dialog removed, chats sorted by activity and grouped by recency, project filter and picker; still D, no renderer test. |
| 2026-12-01 | Free pool C to B: keyless gateway exercised live, Settings card seen rendered and working. |
| 2026-12-01 | Doc gardening added under self-improvement (still C: scan tested and run on this repository, no agent run). |
| 2026-12-01 | First scoring. Added domains: free pool (C), headless (B). Context and caching held at B with new untested-live parts. |
<!-- generated:end trend -->

## Raising a grade

- **C to B** is almost always one recorded live run. Write it up in an execution plan, put the date in the [design-doc index](design-docs/index.md), then change the letter here.
- **B to A** needs the domain's rows in the debt tracker closed.
- **D to C** for the renderer means a first interaction test: open Settings, assert the provider cards and the pool card render, save, reload.
- Lower a grade the day you find the evidence was wrong. A stale B is worse than an honest C.
