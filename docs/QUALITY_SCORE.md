# Quality score

A grade for each product domain and each architectural layer, with the evidence behind it and the gap that holds it down. The point is to see at a glance where the next hour is best spent, and to watch the grades move.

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

| Domain | Grade | Evidence | What holds it down |
| --- | --- | --- | --- |
| Privacy boundary | **B** | ~23 test titles; security audit 2026-10-30 closed the holes it found and added tests naming each | No recorded live run showing a non-Claude provider receiving a filtered payload |
| Consent and spend | **B** | ~16 test titles; holds and per-call ceilings tested | Non-Anthropic providers ship unpriced, so the ceilings cannot bind them (tracked) |
| Execution sandbox | **B** | ~22 test titles, including ones that run real commands against the real sandbox and assert on exit codes | Allow-by-default profile, weaker than a container, by necessity on macOS (stated in the doc) |
| Web fetch and search | **B** | ~23 test titles; every redirect hop and special-use range tested | DNS rebinding is narrowed, not closed (tracked) |
| Browserbase fetcher | **C** | 4 test titles | Never called live; redirect validation waits on the live 3xx contract (tracked) |
| Tiers and routing | **B** | ~12 test titles; live evals 2026-10-30 and 2026-10-31 (23 tasks x 3 runs) | The eval suites are small and mostly substring-graded (tracked) |
| Free pool | **B** | 14 tests against stand-in endpoints (ranking, floors, failover, cooldowns, sticky sessions); the keyless gateway answered live 2026-12-01 and the Settings card was driven in the built app | No keyed provider has been called; their model ids are another project's list from 2026-11-23; no real conversation turn, only the connection test |
| Reasoning loop and checks | **C** | ReAct check, loop hints, auto-loop stops and reviewer checks all tested | Reviewer checks never run on a real turn; the ReAct check accepts any text over two characters (tracked) |
| Subagents, councils, research | **C** | ~17 delegation and ~10 council test titles; hand-over tested | No recorded live multi-agent run; information-gain and posterior heuristics are cruder than their names (tracked) |
| Context, caching, compaction | **B** | ~21 test titles; cache rate observed in live evals | Stepped clearing and digest compaction are new and tested only; server-side context editing is still the open item (tracked) |
| Skills | **C** | 1 test title | Thinly tested |
| Skill graph | **C** | 3 test titles with a stub runner (command lines, consent on add and curate, tool offering, project paths) | The graph's Python tools have never been run from the app; the map window never opened |
| Script tool | **C** | 7 test titles | Off unless execution is on; no recorded live run |
| Self-improvement | **C** | ~10 test titles, including trial and rollback on a real temporary git repository | No recorded run on a real gap; the coding agent runs with the user's permissions, not in an OS sandbox (tracked) |
| Headless | **B** | 4 tests; health, token, Origin refusal and exit-on-parent-death probed live 2026-12-01 | No real turn has been sent through it; nothing consumes it yet |
| Measuring (evals) | **C** | 3 test titles for the grader; two live runs | Two small suites; the first is at the ceiling for every configuration |
| Packaging | **B** | `npm run dist` produced `Asgard-2026.12.1-arm64.dmg` on 2026-12-01; smoke boot passes | Unsigned and not notarized; no check that an installed build is not older than the data it opens beyond the message added 2026-12-01 |

## Architectural layers

| Layer | Grade | Evidence | What holds it down |
| --- | --- | --- | --- |
| `src/shared` (schemas, types) | **B** | Every IPC argument and every setting passes through these schemas; migrations tested in both directions | Strict settings schema makes an older build unable to read a newer config (now a clear message, still a stop) |
| `src/main/store.ts` | **B** | Real in-memory SQLite in every test | No migration tests for the tree tables themselves |
| `src/main/engine.ts` | **B** | The bulk of the 284 tests | 5,200 lines in one file; a turn's tool events are not stored, so a trajectory cannot be replayed after the fact (tracked) |
| `src/main/providers.ts`, `pool.ts` | **B** | Transport tests through an injected `fetch`; pool logic is pure and tested alone | Anthropic SDK is 0.78, a major version behind (tracked) |
| `src/main/index.ts` (IPC, window, consent dialog) | **C** | Smoke boot; headless path probed live | No unit tests: handler validation and the trusted-sender check are exercised only by running the app |
| `src/preload` | **C** | Smoke boot asserts the bridge exists and Node is not exposed | 45 lines, nothing else tested |
| `src/renderer` | **D** | Smoke boot renders the first screen | No component or interaction tests. Settings, the pool card and the strain note have never been asserted to render |

## Trend

| Date | Change |
| --- | --- |
| 2026-12-01 | Skill graph added (C). Execution sandbox and web held at B: the trust-once gate became a per-command prompt with `always`, and the web under private memory asks instead of refusing; both tested, neither seen in the built app yet. Renderer: new-chat dialog removed, chats sorted by activity and grouped by recency, project filter and picker; still D, no renderer test. |
| 2026-12-01 | Free pool C to B: keyless gateway exercised live, Settings card seen rendered and working. |
| 2026-12-01 | Doc gardening added under self-improvement (still C: scan tested and run on this repository, no agent run). |
| 2026-12-01 | First scoring. Added domains: free pool (C), headless (B). Context and caching held at B with new untested-live parts. |

## Raising a grade

- **C to B** is almost always one recorded live run. Write it up in an execution plan, put the date in the [design-doc index](design-docs/index.md), then change the letter here.
- **B to A** needs the domain's rows in the debt tracker closed.
- **D to C** for the renderer means a first interaction test: open Settings, assert the provider cards and the pool card render, save, reload.
- Lower a grade the day you find the evidence was wrong. A stale B is worse than an honest C.
