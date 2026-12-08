# Plans

Plans are part of the repository. An agent picking up work here has no access to a conversation, a meeting or anyone's memory, so anything that explains why the code is the way it is, or what is half done, is written down and committed beside it.

## Which kind of plan

| The change is | Write |
| --- | --- |
| Small and contained: a bug fix, one function, a copy change | Nothing separate. Say what and why in the commit message. |
| A few steps in one domain, done in one sitting | A lightweight plan: a short checklist at the top of the commit or pull request description. Not kept after it merges. |
| Multi-step, risky, spanning domains, or likely to outlive one session | An execution plan in [`exec-plans/active/`](exec-plans/active/), kept current as the work goes. |

When unsure, write the execution plan. It costs ten minutes and saves the next agent from rediscovering every decision.

## Execution plans

One file per piece of work, named `YYYY-MM-DD-short-name.md`, in `exec-plans/active/` while it is in progress.

```markdown
# Title (date started)

> Status: active | completed | abandoned. One line on where it stands.

## Goal
What will be true when this is done, and why it is worth doing.

## Approach
How, in a paragraph. What was considered and not chosen.

## Steps
<!-- generated:start steps ... -->
<!-- generated:end steps -->

## Decision log
- YYYY-MM-DD: what was decided, and the reason. Include the things tried that did not work.

## Verification
What was actually run, and what was not. Keep "tests pass" and "exercised live" apart.

## Left open
What this did not finish. Each item also goes in the tech-debt tracker.
```

A plan's steps are data. They live in [`exec-plans/plans.json`](exec-plans/plans.json), one row a step (`n`, `step`, `done`, and for a done step `evidence` and `date`), and `npm run docs` writes the checklist into the plan between the two `generated` lines. The prose of a plan is Markdown because it is read once and argued with; progress is rows because it is updated many times, and a progress log kept as prose grows until nobody can find the open step in it. The generator refuses a step over 320 characters, and a done step with no evidence or no date. Plans written before 2026-12-02 keep their steps inline until they are next touched.

Steps still open, across the active plans tracked this way:

<!-- generated:start open-steps from docs/exec-plans/plans.json by `npm run docs` -->
| Plan | Step | Still to do |
| --- | --- | --- |
| [2026-12-04-parallel-turns-access](exec-plans/active/2026-12-04-parallel-turns-access.md) | 8 | Exercise in the installed app: two chats at once, an auto-loop past four turns, a command under full-disk scope, a free-pool auto-loop with no spend prompt. |
| [2026-12-02-hill-climbing](exec-plans/active/2026-12-02-hill-climbing.md) | 8 | One real objective in the installed app (a competition bot or a Kaggle folder), with a restore. |
| [2026-12-02-hill-climbing](exec-plans/active/2026-12-02-hill-climbing.md) | 12 | A live task that makes the step back fire, and one that uses measured branches. |
| [2026-12-08-scheduled-work](exec-plans/active/2026-12-08-scheduled-work.md) | 6 | A real schedule in the installed app: one `after_process` on a real background run, and one repeating schedule whose check skips. |
<!-- generated:end open-steps -->

Rules that keep them useful:

- **Update it as you go, not at the end.** The decision log is written when the decision is made. A plan reconstructed afterwards leaves out the dead ends, which are the valuable part.
- **A step is ticked only with its evidence beside it.** "Done" without how it was checked is not done, and for a plan in `plans.json` the generator will not write it.
- **Finish by moving it.** When the work is complete and verified, set the status line and move the file to [`exec-plans/completed/`](exec-plans/completed/). If it was dropped, say why and move it there too, marked abandoned.
- **Carry what is left into the [tech-debt tracker](exec-plans/tech-debt-tracker.md)** (an entry in `docs/exec-plans/tech-debt.json`, then `npm run docs`), so open items are in one place rather than scattered at the bottom of old plans.
- **Change the design doc in the same commit as the behaviour.** A plan says what was done; the design doc says how the thing works now, in three sections: Rules, How it works, History. A dated finding or a measurement goes in the doc's history file under `exec-plans/completed/`, not in the doc.

## What is here

- [`exec-plans/active/`](exec-plans/active/): work in progress. Read these before starting anything nearby.
- [`exec-plans/completed/`](exec-plans/completed/): finished work, kept as the decision record. The dated entries from October and November were moved here verbatim from the old root `PLAN.md`.
- [`exec-plans/tech-debt-tracker.md`](exec-plans/tech-debt-tracker.md): everything known to be wrong, missing or unverified.

The memory tree inside the app also has nodes of kind `plan`. Those are the user's project plans, managed by Astro at run time. They are unrelated to these files.
