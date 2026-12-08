# Scheduled work and the check before a model (2026-12-08)

> Status: **active**. Built, type-checked and tested 2026-12-08. Open: a real schedule in the installed app (step 6).

## Goal

A turn can start by itself in the conversation that asked for it: at a time, on an interval, on a cron line, or when a background process exits. A repeating one can carry a check command that runs before any model and skips the run when there is nothing to do. This is what long scored work was missing: the turn that starts a training run ends, and until now nothing came back to read the score.

## Approach

A `schedule` tool writes rows to a `schedules` table after the user approves the task and the check in full. Main calls `Engine.runDue` on a timer while there is a window. The pure part (cron, next due time, the check's verdict) is `src/main/schedule.ts`, tested without a clock.

Considered and not chosen:

- **A headless route that an outside script calls to trigger a run.** It would need the port open in the windowed app, and headless can approve nothing. Waiting on a background process the conversation already owns covers "when the long job ends" with no new way in.
- **Letting a scheduled run pre-approve its own commands.** That is a standing grant written by a model. A scheduled turn asks the way its conversation asks; a conversation where the user already answered "don't ask again" keeps that for as long as the app is open.
- **A scheduler that survives the app being closed (launchd).** A second process that starts model calls with nobody at the window is a different product. A missed schedule runs once on opening instead.
- **An interface for the list.** `list` and `remove` are the model's; a panel is a look decision and goes through a swipe deck. Tracked as debt.

## Steps

<!-- generated:start steps -->
- [x] 1. The pure part in `src/main/schedule.ts`: cron, next due time, and the check's verdict. Verified 2026-12-08: Tests: "a cron line is read in local time with lists, ranges and steps, and one that cannot be read is refused", "a check skips on exit 10 or on unchanged output, a broken check fails open, and a run of skips is ended by its limits".
- [x] 2. A `schedules` table and the `schedule` tool (add, list, remove), with adding put to the user as `schedule-add`. Verified 2026-12-08: Test: "the schedule tool is offered only where schedules are kept, and nothing is stored until the user has read the task and the check".
- [x] 3. `Engine.runDue`: the check, the skip, the turn, a busy or closed conversation, the daily ceiling, and a process that has exited. Verified 2026-12-08: Tests: the six engine titles in `tests/schedule.test.ts`, among them "a check approved under one folder does not run under another, or with commands switched off: the schedule stops". Checks ran as real commands through a stand-in executor.
- [x] 4. Wire the timer in `index.ts` for the windowed app only, and have the renderer read back a turn it did not send. Verified 2026-12-08: Type-checked. Not run: the timer has not been seen to tick in the app.
- [x] 5. Design doc, folder rules, architecture, quality score and debt; typecheck, prettier and the full test run. Verified 2026-12-08: `npm run docs`; `npx tsc --noEmit` and `npx prettier --check src tests` clean; `npm test` 450 of 450.
- [ ] 6. A real schedule in the installed app: one `after_process` on a real background run, and one repeating schedule whose check skips.
<!-- generated:end steps -->

## Decision log

- 2026-12-08: the check's approval is tied to the folder, scope and network setting it was shown with, by the key folder trust already uses. Changing any of them stops the schedule rather than running an approved string somewhere it was not approved for.
- 2026-12-08: past the daily ceiling a scheduled run waits and stays due. Raising the spend prompt for a turn nobody just asked for would train the user to click through it.
- 2026-12-08: a scheduled turn is not marked `auto`. That flag lifts the spend ceilings for the auto-loop's own turns, which is the opposite of what an unattended turn should get.
- 2026-12-08: a check that crashes or times out runs the model (fails open); `max_skips` and `force_hours` bound a run of skips. Both follow the assistant this was compared against.
- 2026-12-08: a repeating schedule counts its next time from the run, not from when it was due, so an app closed for a day owes one run.
- 2026-12-08: cron is five numeric fields, local time, no names or macros, so the stored line is what is read back.

## Verification

- `npx tsc --noEmit` and `npx prettier --check src tests`: clean, 2026-12-08.
- `npm test`: 450 of 450, 2026-12-08. Scripted transport; the check commands in the tests are real commands run with `/bin/sh` through a stand-in executor, not through `sandbox-exec`.
- Not exercised live: no schedule has fired in the built app, and the timer in `index.ts` has not been seen to tick.

## Left open

- A real schedule in the installed app (step 6).
- No interface lists or stops schedules; it is done by asking. In the tech-debt tracker.
