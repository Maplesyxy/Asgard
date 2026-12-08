# Design docs

One document per domain: what it does, why it is built that way, and what was tried first and failed. The text of each was written as the code was, and moved here from the old single-file `AGENTS.md` on 2026-12-01 without rewording.

Start with [core-beliefs.md](core-beliefs.md) (the principles) and [conventions.md](conventions.md) (the hard rules).

## Catalogue

"Tests" means the behaviour is asserted in `tests/` against real SQLite and scripted transports. "Live" means it has been run against a real provider, sandbox or OS, with the date. A blank is not a pass: it means nobody has recorded doing it.

<!-- generated:start catalogue: `npm run docs` writes this table from the front matter of each doc. Edit the doc, not the table. -->
| Doc | Covers | Tests | Live | Reviewed |
| --- | --- | --- | --- | --- |
| [consent-and-spend](consent-and-spend.md) | The one consent seam, the `always` answer, per-call spend holds, daily ceiling | yes | not recorded | 2026-12-08 |
| [context-and-caching](context-and-caching.md) | Cache-correct ordering, standing rules listed and recalled by subject, clearing in steps, compaction from a digest, strain | yes | cache rate seen in live evals; stepped clearing on long real turns 2026-12-02 (which found that the `cleared` flag was being sent to the provider); rule recall run over a copy of the real memory 2026-12-02; digest and stepped clearing: never | 2026-12-02 |
| [conventions](conventions.md) | The hard rules, in full | partly (each rule's own tests) | n/a | 2026-12-01 |
| [core-beliefs](core-beliefs.md) | The principles the rules come from | n/a | n/a | 2026-12-02 |
| [deep-research](deep-research.md) | A Claude lead, counted batches of quick-tier researchers, the supervisor check, the citation pass, the rubric judge | yes | one research question end to end on 2026-12-02 (lead on the deep model, researchers on the quick model, sources attached) | 2026-12-02 |
| [execution-and-web](execution-and-web.md) | Sandbox scopes, per-command consent, the web under private memory, page fetch, search, Browserbase | yes; sandbox tests run real commands | 2026-12-02 observations predate the 2026-12-04 scope changes; current scope behavior not verified live; background process and page window exercised 2026-12-06 in the built app on a scratch profile (one free-pool turn: server started, curl 200, window opened on it with no bridge), window not seen by a person | 2026-12-06 |
| [free-pool](free-pool.md) | Pooled free-tier providers, floors, failover, one key each | yes, against stand-in endpoints | keyless gateway: real turns with tool calls, 2026-12-01 and 2026-12-02. Keyed providers: never, ids unconfirmed | 2026-12-02 |
| [headless](headless.md) | The loopback port, its token and what it cannot approve | yes | health, auth and exit-on-parent probed 2026-12-01; two real turns 2026-12-02 (free pool model) | 2026-12-02 |
| [interface-tests](interface-tests.md) | The run that opens the built app and drives it; the IPC guard and its tests | yes (the guard); the interface run is itself the test | scratch profile in the built app, 2026-12-02 | 2026-12-02 |
| [measuring](measuring.md) | The eval harness and what its numbers can and cannot say | thin | 2026-10-30, 2026-10-31; the climb suite on 2026-12-02 (quick 6/7, deep 3/3 on the ladder tasks) | 2026-12-02 |
| [notifications](notifications.md) | Desktop notifications, the same line on a phone through an ntfy topic, what may be in it, and the `notify` tool | yes | never | 2026-12-05 |
| [privacy-boundary](privacy-boundary.md) | Private memory, sealed replies, who may receive what | yes | a non-Claude model was given one private and one ordinary pinned note on a real turn, 2026-12-02: it answered from the ordinary one and said the other was withheld. The `web-private` prompt: never. Audited 2026-10-30 | 2026-12-02 |
| [reasoning-loop](reasoning-loop.md) | ReAct check, capability switches, auto-loop, reviewer checks | yes | 2026-12-02 observations predate the 2026-12-04 loop changes; current behavior not verified live | 2026-12-04 |
| [scheduled-work](scheduled-work.md) | Turns that start by themselves (at a time, on an interval, on a cron line, when a background process exits) and the check that runs before any model | yes | never | 2026-12-08 |
| [scored-work](scored-work.md) | Objectives, attempts as rows, checkpoints of the working folder, the rendered record, the done-gate and the step back | yes; checkpoint tests run real git, climb tests run real commands in a scratch folder, and the climb eval's dry run uses the real sandbox | 2026-12-02 observations predate the 2026-12-04 auto-loop changes; current behavior not verified live | 2026-12-04 |
| [self-improvement](self-improvement.md) | Gap ledger, worktree runs, proposals, trial and rollback, doc gardening | yes | three gaps worked and applied by the installed app on its own, 2026-12-01 and 2026-12-02; doc gardening: the scan ran on this repository 2026-12-01, no agent run yet; pull requests: never against GitHub; diagnostics: scripted tests only, never called on a real turn | 2026-12-04 |
| [side-panel](side-panel.md) | Cards in the conversation, the side bar's Pinned and Projects sections, chat-list run status, the panel, versions, opening while a reply is written, pop-out and download | no | built app on a scratch profile 2026-12-01; chat-list status, self-opening, download and pop-out not verified | 2026-12-06 |
| [skill-graph](skill-graph.md) | The user's local repo and website graph as a tool: query, add, curate, the map window | yes, with a stub runner | 2026-12-02 observations predate the 2026-12-04 auto-loop changes; current behavior not verified live | 2026-12-04 |
| [skills-and-scripts](skills-and-scripts.md) | Skill nodes, the sandboxed script tool | yes: skills have their own file (front matter, import, links, the index); script tool as before | the script tool ran on a real turn 2026-12-02 (free pool model); skills: not recorded | 2026-12-02 |
| [subagents-and-research](subagents-and-research.md) | Roles, delegation, councils, best-first branching, experiments, research workers, citations | yes | not recorded; best-first branching: never | 2026-12-02 |
| [tiers-and-routing](tiers-and-routing.md) | Deep/quick/worker, self-triage, latency; one loop and the advisor mesh removed 2026-12-01 | yes | 2026-10-30 and 2026-10-31 observations predate the 2026-12-04 routing changes; current behavior not verified live | 2026-12-04 |
<!-- generated:end catalogue -->

## Keeping this honest

- A doc is "reviewed" on the date someone last read it against the code, not the date it was last edited.
- Change "Live" only with a date and a pointer to where the run is written up (an execution plan under `../exec-plans/`).
- A new design doc gets a row here in the same commit. `npm test` fails if a file in this folder is missing from the table, or the table names a file that does not exist.
