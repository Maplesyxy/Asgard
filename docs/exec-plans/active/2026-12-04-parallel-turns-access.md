# Parallel chats, auto-loop completion and terminal reach (2026-12-04)

> Status: **active**. Built, type-checked and tested 2026-12-05; installed. Open: real turns in the installed app (step 8).

## Goal

Keep separate chats working at once and show their state in the chat list. Let an auto-loop continue until its independent reviewer is satisfied or the user stops it, without configured iteration, tool, spend, or daily improvement caps. Make free-pool review stay free. Let the user explicitly grant terminal access outside the home folder while retaining command consent and protected-path denials.

## Approach

Give each chat its own abort controller and turn-local budget state. Keep the chat stream keyed by session ID. The auto-loop bypasses configured call, tool-round, spend, and daily improvement ceilings, but commands that reach user files still require the existing consent prompt. A free-pool request uses the pool for its completion check and zero-cost calls never trigger spend approval. Add an explicit full-disk execution scope; continue denying credentials and persistence paths.

## Steps

<!-- generated:start steps from docs/exec-plans/plans.json by `npm run docs`; edit the rows, not this list -->
- [x] 1. Run chats concurrently with per-session cancellation, a spinner in the chat list while a chat runs and a tick when it finished unseen. Verified 2026-12-05: Tests: "two chats run at once: one waiting on a prompt does not hold the other", "stopping one chat leaves the other running". Interface: `npm run test:ui`, the chat status check (27 of 27), with injected engine events. Two real turns at once: not yet.
- [x] 2. Let auto-loop turns continue until reviewer satisfaction or user cancellation, bypassing configured turn, tool-round, spend and daily improvement caps; keep command approvals. Verified 2026-12-05: Tests: "the auto-loop has no turn limit: it runs until the reviewer is satisfied", "the auto-loop is not stopped by the spend ceilings, and never asks to pass one". Added on review: three unreadable reviews in a row end the loop. Not run live.
- [x] 3. Use the free pool for auto-loop review when the user selected it, so review does not invoke a paid fallback or ask for spend approval. Verified 2026-12-05: Tests: "a free-pool auto-loop is reviewed on the pool, and nothing asks to spend", "a free-pool turn outside a loop never asks to spend either". Scripted transport; not run against the real pool.
- [x] 4. Bypass the daily self-improvement run cap for gaps reported during auto-loop while preserving the off switch, consent prompt and single-run guard. Verified 2026-12-05: Test: "a gap from an auto-loop may start a run past the daily cap, but never past the off switch". The scheduler path from a real loop: not run.
- [x] 5. Add full-disk terminal scope with explicit UI choice, user-file consent and existing secret/persistence denials. Verified 2026-12-05: Tests run real commands: "the full-disk scope works in a folder outside home, which the home scope refuses", "the full-disk scope still cannot read keys or write a startup file", "the full-disk scope has no network unless the setting allows it". A real turn under full scope in the installed app: not yet.
- [x] 6. Update design docs and generated plan indexes. Verified 2026-12-05: `npm run docs`; the docs tests pass.
- [x] 7. Finish what the first pass left: merge with notifications, six type errors, stale auto-loop tests, the missing tick, a per-chat stop that kills its own command, and an end for a loop whose reviewer cannot answer. Verified 2026-12-05: 2026-12-05: `npx tsc --noEmit` and prettier clean; `npm test` and `npm run test:ui` (27 of 27) as recorded under Verification.
- [ ] 8. Exercise in the installed app: two chats at once, an auto-loop past four turns, a command under full-disk scope, a free-pool auto-loop with no spend prompt.
<!-- generated:end steps -->

## Decisions

- Full-disk access remains behind a Settings choice and command-level consent. Existing credential and persistence denials remain in force.
- Auto-loop budget overrides affect only loops. User cancellation remains available; an answer that did not change no longer ends the loop.
- 2026-12-05: the first pass was written without running anything and did not type-check. It was finished in a second session on top of the notifications branch.
- 2026-12-05: an unreadable completeness review is asked again rather than answered with a new turn, and three in a row end the loop unsatisfied. The first pass retried forever by writing new answers; with no other ceiling left, a reviewer that cannot answer would have spent without end.
- 2026-12-05: the tick was asked for and the first pass recorded "no tick is shown". It is shown: when a turn finishes in a chat that is not on screen, until that chat is opened.
- 2026-12-05: the chat list takes running and finished from the engine's stream events, not only from the send this window made, so the interface test can drive it and a turn started elsewhere still shows.
- 2026-12-05: the auto-loop no longer records an "unsatisfied" gap, because it no longer runs out of turns.

## Verification

- `npx tsc --noEmit`: clean, 2026-12-05.
- `npm test`: 430 of 430, 2026-12-05.
- `npm run test:ui`: 27 of 27 in the built app on a scratch profile, 2026-12-05, including the chat status check.
- Not verified: anything in step 8. The free-pool path is tested with a scripted transport only.
