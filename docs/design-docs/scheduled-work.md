---
description: Turns that start by themselves (at a time, on an interval, on a cron line, when a background process exits) and the check that runs before any model
covers: [src/main/schedule.ts, src/main/engine.ts, src/main/store.ts, src/main/index.ts]
tests: yes
live: never
reviewed: 2026-12-08
---
# Scheduled work

Code: src/main/schedule.ts (`parseCron`, `nextCron`, `nextDue`, `checkVerdict`), src/main/engine.ts (the `schedule` tool, `scheduleTool`, `runDue`), src/main/store.ts (the `schedules` table), src/main/index.ts (the timer).

## Rules

- The `schedule` tool exists only where schedules are kept, and nothing is stored until the user has read the task and the check. Test: "the schedule tool is offered only where schedules are kept, and nothing is stored until the user has read the task and the check".
- A due schedule starts a turn in its own conversation with the task verbatim, and a one-off fires once. Test: "a schedule that is due starts a turn in its own conversation with the task verbatim, and a one-off fires once".
- A check that says there is nothing to do wakes no model. Test: "a check that exits 10 or prints nothing new wakes no model, and one that finds something hands its output to the turn".
- A broken check fails open, and a run of skips is ended by its limits. Test: "a check skips on exit 10 or on unchanged output, a broken check fails open, and a run of skips is ended by its limits".
- A check runs only under the folder, scope and network it was approved under. Test: "a check approved under one folder does not run under another, or with commands switched off: the schedule stops".
- A scheduled run never raises the spend prompt. Test: "a scheduled run never raises the spend prompt: past the daily ceiling it waits and stays due".
- A conversation that is busy keeps its schedule due, and a deleted conversation's schedules go with it. Test: "a conversation that is running a turn keeps its schedule due, and deleting a conversation takes its schedules with it".
- A schedule that waits on a background process fires when it exits. Test: "a schedule waiting on a background process fires when it exits, with its exit code and the last of its output".
- A repeating schedule counts from now, not from when it was last due. Test: "a repeating schedule counts from now, so a closed app owes one run and not one per interval it missed".
- Cron lines are five numeric fields in local time. Test: "a cron line is read in local time with lists, ranges and steps, and one that cannot be read is refused".

## How it works

### What it is for

Scored work runs long: a training run, a batch of games, a submission that is graded an hour later. Before this, the turn that started such a job ended, and nothing came back to read the result unless the user did. A schedule is a turn that starts by itself in the conversation that asked for it. There are four ways to say when: `at` a time, `in_minutes`, `every_minutes`, a `cron` line, or `after_process`, which waits for a background process this conversation started with `run` and `background: true` and is handed its exit code and the last of its output. The last one is the hill-climbing case, and it replaces polling.

### Rows, not notes

A schedule is a row in `schedules`: the conversation, a name, the task verbatim, the kind and its spec, when it is next due, the check command and what it was approved under, the limits, and counters the harness writes (`runs`, `skips`, `last_hash`, `last_run_at`, `last_note`). The model writes the name, the task and the check; the user reads all three before they are stored; everything after that is written by code. `list` renders the rows, so what a model is told about a schedule is what is in the table.

At most 8 active schedules in a conversation and 24 in all, and a repeating one is at least five minutes apart.

### The check

A repeating schedule that woke a model every time would spend on every tick to learn that nothing changed. So a schedule can carry a check: a shell command run before any model. `checkVerdict` reads it:

- exit 10: skip, nothing is spent;
- with `skip_unchanged`, exit 0 and the same output (by SHA-256) as at the last run that woke a model: skip;
- anything else, including a crash or a timeout: the turn runs, with the command, its exit code and what it printed in the request, marked as data. A check that fails open costs one turn; one that failed closed would silence its schedule for good.

`max_skips` and `force_hours` end a run of skips, so "nothing changed" cannot hide a check that has stopped measuring anything.

### Consent

Adding a schedule goes through `Engine.approve` with the kind `schedule-add`. The prompt shows the name, when, the task in full and the check command in full with the folder it runs in and whether it has the network. It is yes or no; there is no "always".

That one answer stands for two things that would otherwise ask each time, and both are kept narrow:

- **The check runs without asking again.** It is the exact string that was shown, run through the executor in the folder, scope and network setting that were shown. Those three are stored with the row (`check_reach`, the same key folder trust uses). If any of them is different when the schedule comes due, or command execution has been switched off, the check does not run and the schedule is stopped with a note saying to add it again. A check is refused outright when commands are off or the scope is the isolated sandbox.
- **The turn starts without being asked for.** It is an ordinary turn: not `auto`, so the per-turn spend allowance applies; a command in it asks the way any command in that conversation asks; a private conversation stays private. Past the daily ceiling it does not raise the spend prompt, because nobody asked for this turn just now: it waits, stays due, and runs once the day has turned over.

### When it fires

Main switches `engine.scheduling` on when there is a window and calls `runDue` every thirty seconds. Headless and tests leave it off: the tool is absent and nothing fires, because with no window nothing in the turn could be approved.

Asgard still cannot wake itself. A schedule fires only while the app is open; one that came due while it was closed runs once when it opens, and a repeating one counts its next time from then.

`runDue` leaves a schedule due when its conversation is already running a turn, and runs different conversations side by side. The row is advanced before the turn starts, so a run that dies half way is not started again on the next tick. A schedule whose conversation was closed or deleted is stopped.

The renderer needs nothing new: it already takes running and finished from the engine's stream events, and now reads the conversation back from the store when a turn it did not send finishes.

## History

- 2026-12-08: built by hand after comparing Asgard with a chat assistant that schedules its own follow-ups and skips them with a zero-model preflight. The improver had twice tried a `remind` tool on 2026-12-05 and rolled it back for an unrelated build failure. Decisions are in the [plan](../exec-plans/active/2026-12-08-scheduled-work.md).
