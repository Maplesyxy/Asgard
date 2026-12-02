# Command output condensed by rules before any model (2026-12-01)

> Status: **completed**. Implemented and tested the same day; measured on fixtures, on logs from this checkout, and on 2026-12-02 through the real engine and sandbox executor with a scripted model. Not yet on a turn driven by a real model (tracker #29).

## Goal

A `run` or `script` result used to enter the context whole below `toolOutputTokens` (a 1,900-token test log untouched), as a head-cut preview above it (an error at line 400 gone from the preview) and, above three times the limit, through a paid worker digest that reads all of it. The first item of [the repository comparison](2026-12-01-skill-graph-repos-compared.md) was squeez's model-free pipeline; this ports it.

## What was built

- `src/main/condense.ts`: `condense(text, {command, prior, limit})`, pure. Duplicate and near-duplicate detection against the turn's earlier outputs (last 16); exact-repeat and template collapse (timestamps, hashes, ids, numbers folded, four or more alike); relevance-ranked truncation above the limit (error words, failing verdicts, file:line references, the command's terms, stack frames; head 5 and tail 10 always; leftover budget filled in order); identifier factsheet from dropped text (16 ids, 256 chars); net-win gate at 24 tokens; anchor survival scored on reductions of nine tenths or more. `tokenEstimate()` by content class.
- `Engine.condenseOutput`: runs on `run` and `script` results, stdout and stderr, before `compress`. When a rule fired the original is filed as a sidechain node (private when the turn is) and named in `result.condensed.original`; under 70% anchor survival the result carries a note to open it. The duplicate window is cleared at turn start with `touchedPrivate` and `webApproved`.
- `tests/condense.test.ts` (10 tests) and `tests/index.ts` as the bundle entry, so new test files are listed rather than appended to `core.test.ts`.

## Measured

Twenty runs each, Apple Silicon, `limit` 2000. Tokens by the content-class estimate.

| output | lines | before | after | cut | rules | latency |
| --- | --- | --- | --- | --- | --- | --- |
| `npm test`, this suite, real log | 336 | 7,015 | 1,926 | 73% | collapse, relevance | 5.4 ms |
| `ls -la node_modules`, real, 380 rows | 380 | 7,574 | 1,628 | 79% | relevance | 4.2 ms |
| container log, 540 lines, one ERROR | 541 | 14,437 | 781 | 95% | collapse | 6.5 ms |
| `git log --oneline`, real, 15 rows | 15 | 246 | 246 | 0% | untouched | 0.1 ms |
| `kubectl get pods`, 59 rows | 59 | 741 | 741 | 0% | untouched | 0.3 ms |
| pytest, 300 passed 3 failed (fixture) | 322 | 5,835 | 395 | 93% | collapse | |
| cargo, 200 crates, 1 error 1 warning (fixture) | 209 | 4,336 | 133 | 97% | collapse | |

In every case the error lines, failing verdicts and `file:line` references of the original are in the result (asserted by the tests). The real `npm test` log was 8,988 tokens by bytes/3 and 7,015 by content class, which is the direction squeez's measurement predicts for dense output's opposite, prose-heavy test names; the flat rule overcounted here.

Against the old path: the 14,437-token container log would have gone to an Opus digest (one paid call, seconds); it now costs 6.5 ms and no call. The 7,015-token test log would have been a 2,000-token head preview with the failures at the end cut off; it is now 1,926 tokens with every failure in it.

## Decision log

- 2026-12-01: **Rules in the engine, not squeez's binary.** The executor is the only runner and the isolated scope cannot reach `~/.claude/squeez`; `squeez wrap` stashes originals in plain text outside the store, which a private turn must not do; and its filters key on shell commands the sandbox never runs. The pipeline is small enough to write (one file, under 400 lines).
- 2026-12-01: **A passing verdict is noise, a failing one is signal.** The first version protected `PASSED` lines from collapsing as if they were errors, and a 300-test run kept all 300. Now only error words and failing verdicts are protected and ranked; passes rank one point for relevance and collapse by template.
- 2026-12-01: **Numbers glued to identifiers are variable parts.** `crate_12`, `v1.3.0`, `test_case_20` did not template with a word-boundary regex, so nothing collapsed on the two fixtures that matter most. Lookarounds on digits instead.
- 2026-12-01: **Anchors are scored on signal lines only.** Counting every path meant a clean 200-crate build scored 4% survival and told the orchestrator to open the original. A path on a progress line is what collapsing is for.
- 2026-12-01: **Leftover budget is spent in order.** A listing whose lines all score zero came back as head and tail only (389 tokens of a 7,574-token `ls`); it now fills to the limit in order, which is never worse than the old head-cut.
- 2026-12-01: **The duplicate window holds originals.** Comparing a re-run with the condensed form of the first run missed the duplicate.

## Through the real engine (2026-12-02)

A scratch profile (execution on, home scope, workspace a 420-file folder under `~/Library/Caches`, `ls` allowlisted, no network) with the real `Executor` and `Store` and a scripted transport that asked for `ls -la src` twice:

| call | sandbox | exit | run time | stdout before | after | rule | original filed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| first | sandbox-exec | 0 | 3,631 ms (first run finds PATH) | 6,194 | 156 | collapse (`[×420 similar]`, count and last entry kept) | 289 lines, as a sidechain node |
| second | sandbox-exec | 0 | 60 ms | 6,194 | 18 | duplicate marker | 289 lines |

The whole turn took 3.8 s with no model latency. Both actions appear in `meta.actions` as ok. The same was tried through the headless port with the keyless pool as the model: the free Nemotron model made eight tool calls in thirty seconds without a usable command (the refusals are fast), then a five-minute call, and the pool went into cooldown; nothing was condensed because nothing ran. A real-model run needs a keyed provider, which only the installed app holds.

## Left open

Tracker #29: live measurement on an execution-heavy suite; `script` per-call results. `CHANGELOG.md` was not written to in this change because the file held unreviewed hunks from an improver run at the time.
