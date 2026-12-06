---
description: Gap ledger, worktree runs, proposals, trial and rollback, doc gardening
covers: [src/main/improve.ts, src/main/engine.ts, src/main/index.ts]
tests: yes
live: three gaps worked and applied by the installed app on its own, 2026-12-01 and 2026-12-02; doc gardening: the scan ran on this repository 2026-12-01, no agent run yet; pull requests: never against GitHub; diagnostics: scripted tests only, never called on a real turn
reviewed: 2026-12-04
---
# Self-improvement

Code: src/main/improve.ts, src/main/engine.ts (`recordGap`), src/main/index.ts (boot check).

## Rules

- A run works in a worktree snapshot, is verified independently, and proposes a diff. Test: "the improver works a gap in a worktree snapshot, verifies independently, proposes the diff, and applies it on approval".
- Applying never touches uncommitted or untracked work, and a change that no longer applies is refused whole. Tests: "an applied improvement leaves uncommitted and untracked work exactly as it was", "a change that no longer applies is refused without touching a single file".
- An unattended apply needs the supervisor, and a supervisor that cannot be reached is a veto. Tests: "the supervisor can keep a passing change from being applied unattended", "a supervisor that cannot be reached is a veto, not a pass".
- A change that crashes the next start, or does not build, is taken back out. Tests: "an applied improvement that crashes the next start is rolled back", "an improvement that does not build is taken back out at once".
- Every applied change and rollback is written to the changelog in the source. Test: "an applied change, and its rollback, are written to the changelog in the source".
- The improver is not an agent tool; `report_gap` is, and never for a subagent. Test: "the model is offered report_gap on every turn, and it is never a subagent tool".
- `diagnostics` shows the model its own failed calls from the call log and nothing of a request: the reason is a redacted `ProviderError` message or absent, it takes no arguments, and it is never a subagent tool. Tests: "diagnostics shows the model its own failed calls with the redacted reason, and nothing of the request", "diagnostics takes no arguments and says so when nothing has failed".
- A doc-gardening run may change only the docs. Test: "a doc-gardening run is briefed to follow the code and may only change the docs".
- A docs pull request pushes the docs change alone and asks first. Test: "a doc-gardening pull request pushes the docs change alone, asks first, and stays a proposal either way".
- Off means off, and the daily cap holds. Test: "the improver refuses when self-improvement is off, when the cap is spent, and records a failed run that produced nothing".

## How it works

### Self-improvement

Asgard keeps a ledger of what it could not do. A gap is recorded from three places and nowhere else: the model's `report_gap` tool (it is told to say so to the user first, then report once), an attachment that had to be skipped (`index.ts` after `Attachments.read`), and the user pressing the flag on a reply. Gaps are deduplicated by fingerprint and counted; a repeat of an applied gap reopens it, a repeat of a dismissed one stays dismissed.

In a private chat the detail is withheld and only the title is kept, because the detail is what a coding agent later reads. One report is answered instead of recorded: a `report_gap` whose title is about running commands or reaching local files while `settings.execution` is off (`settingGap` in `engine.ts`). The result says `recorded: false`, names the setting, and states the two things that hold either way: an interactive login needs the user's own terminal because stdin is closed, and a file can be attached.

The match is on the title only and only with execution off, so with it on the same report is a real gap and is recorded.

### Diagnostics

Asked why Asgard itself keeps failing, the model had nothing to look at: no tool reaches the source or a log, so it guessed at causes and then reported the gap. The `diagnostics` tool (`DIAGNOSTICS` in `engine.ts`, offered beside `report_gap` on every turn) is the one view it has. It returns the ten newest rows of the call log whose call failed in transport (time, provider, model, purpose, seconds), how many calls were made and failed in the last day, and a note stating the boundary: the source and log files are not readable from a chat, a cause the rows do not show is unknown rather than guessed, and what the user saw goes to `report_gap` so the improver, which does read the source, can look.

The reason on a row is the `ProviderError` message, which is built from a status and a cause and is what the user was already shown. It is held in memory for the current run only (`failureReasons`, fifty at most), so a failure from before the last start says its reason was not recorded. An error that is not a `ProviderError` has no reason kept, because its text is not known to be free of the request. Nothing new is written to disk, the call log's `reason` and session columns are not returned, and the tool reads no file and makes no call.

`Improver` (`src/main/improve.ts`) turns an open gap into a proposal. It is not an agent tool and Astro cannot call it: it is a main-process subsystem triggered by fresh gaps (debounced, bounded by `improveRunsPerDay`, off when `selfImprove` is `off`). A run creates a git worktree on a new branch from HEAD, snapshots the working tree onto it (uncommitted changes and untracked files included, committed as a baseline) so the agent works on the code that is actually running, symlinks `node_modules`, and hands the gap to a coding agent -- the Claude Code CLI in `-p` mode with edit tools and a short allowlist of build/test commands.

The agent's claim that tests pass is not trusted: the harness runs the typecheck and `npm test` itself afterwards and records the verdict. The diff against the baseline becomes a proposal (`action: "improve"`), shown in the same place as rule proposals with the summary, diffstat and check results. Approving applies the patch to the checkout with `git apply --3way` (as uncommitted changes, so the user commits when they choose), removes the worktree, and rebuilds (`npm run build`; `npm run dist` as well when packaged, after which the user installs the new DMG). Dismissing removes the worktree and branch.

`selfImprove: auto` applies a proposal whose checks passed without asking; the default is `propose`.

The convention below that forbids agent filesystem and shell access still holds for Astro. The improver is the one process that edits Asgard's code, and it does so in an isolated worktree, behind the proposal flow, with the test suite as the referee.

Two limits on that, both load-bearing. Approving a proposal gates _applying a diff_; it does not gate the run that produced it, and the run executes a coding agent and `npm test` under the user's account from a gap the model recorded by itself. So an automatic run asks first (`ConsentRequest.kind === "improve-run"`); a run the user starts is already consent. And a git worktree is **source** isolation, not OS isolation: the agent edits a copy of the tree, but with the user's own permissions, and it can rewrite the package scripts that the allowed `npm test` then invokes.

`env()` no longer spreads `process.env` wholesale, which had been handing the agent every provider credential. A real sandbox around the agent is the stronger answer and is not what this is.

### Starting a run, and where the source is

`Improver.blocked()` is the one answer to "can a run start": self-improvement off, the daily limit, no source folder, no `claude` on the PATH, or a run already going. The "Improve now" button asks it first and shows the reason. A fresh gap reported during auto-loop bypasses the daily run limit; self-improvement off, the existing consent prompt, and the one-agent-at-a-time guard still apply. Test: "a gap from an auto-loop may start a run past the daily cap, but never past the off switch".

The source folder is `repoPath` from Settings when set. Otherwise a development run uses the folder it was started from, and an installed app uses the checkout it was built from (`scripts/build.mjs` injects it as `__ASGARD_BUILT_FROM__`) when that folder still holds a git repository.

### Applying a change

`Improver.accept` applies the proposal's diff to the checkout with `git apply --check` and then a plain `git apply`, working tree only. It does not use `--3way`. A three-way apply implies `--index`: it works from the committed version of each file and writes its result over the working copy. They were recovered from the run's own baseline snapshot, which is the only reason nothing was lost. The user's uncommitted edits are the baseline the diff was made against, so a plain apply is the correct one, and when it does not apply cleanly nothing is touched and the gap is marked failed with the worktree kept.

The same run showed why the plain apply had failed in the first place: the worktree's `node_modules` is a symlink to the checkout's (so the checks can run), `git add -A` staged it, and the diff carried it. The diff, its stat and the docs-only check now exclude `node_modules`, `work` and `dist`.

### Supervisor, changelog, and restarting when idle

**Supervisor.** In `auto` mode a change whose checks pass is read once more before it is applied: `supervise` in the improver's options, wired in `index.ts` to the deep tier, the strongest model there is a key for. It is given the gap, the check results and the diff, and refuses a change that weakens a privacy, consent or sandbox guarantee, widens reach, removes tests, sprawls past the gap, or does not address it. A veto leaves the proposal for the user with the reason in its summary.

A supervisor that cannot be reached is a veto, because "could not check" is not "checked"; with no Anthropic key there is no supervisor and auto-apply behaves as before. The coding agent itself still runs on whatever model the Claude Code CLI is logged in with.

**Changelog.** Every applied change is written to `CHANGELOG.md` at the root of the source, newest first: the date, the gap, the agent's summary, the files, the check results and why it was made. A rollback is written the same way. It is part of the checkout, uncommitted like the change itself, so it travels with the code.

**Restart when idle.** A rebuilt change takes effect on the next start. That start is not forced: `restartWanted` is set when the rebuild finishes, and a five-second check restarts only when no turn is in flight and no improvement run is running or waiting (`Improver.occupied`). A development run relaunches onto the rebuilt bundle. An installed app swaps itself for the build the rebuild just produced, from a small detached script that outlives it (the previous bundle is kept until the copy succeeds and put back if it fails), then opens again.

Because a restart now does pick the change up in both cases, the improvement trial applies to an installed app too.

What is still outside: a build that cannot start at all. The trial needs the app to reach `bootCheck`; an installed app that dies before that has nothing running to take the change back out.

### Doc gardening

`Improver.garden()` is the recurring pass that looks for that. It is called on a timer from `index.ts` (a minute after start, then every six hours) and decides for itself whether `docGardenDays` (seven by default, zero is off) have passed since the last one.

The pass is a scan with no model (`docDrift` in `src/main/docgarden.ts`), because the scan is the part that recurs and most scans find nothing. It reports three kinds of drift in `AGENTS.md`, `ARCHITECTURE.md` and the living files under `docs/`: a path in backticks that no longer exists, a code name in backticks (camelCase or CONSTANT_CASE) that appears nowhere in the source, and a design doc whose code changed after the Reviewed date in the index. Execution plans are not scanned: they are logs, and a note naming a function that has since gone is a record, not an error.

Only a scan that finds something wakes a model, and it does so through the same door as any other gap. The findings are recorded as a gap of kind `docs`, fingerprinted on the findings themselves so the same drift seen next week counts up on one gap instead of opening another, and the improver works it under `docPrompt` rather than the capability-gap prompt: make the doc true to the code, never the reverse; where the code looks wrong, add a row to the debt tracker and leave both alone; set the Reviewed date only after reading the doc against the code.

The run still asks before it starts, still runs in a worktree, and its result is still a proposal the user approves, which is this app's pull request. Nothing is pushed anywhere.

One thing is held by code rather than by the prompt: a `docs` run that changed any file outside `AGENTS.md`, `ARCHITECTURE.md` and `docs/` is failed and nothing is proposed (`DOC_PATHS`). "Mostly docs" is how a doc pass becomes an unreviewed code change.

A missing path that git ignores is not reported: a doc may name a place that exists only after a build, and a fresh clone or the improver's own worktree does not have it.

What the scan cannot see is a paragraph that describes behaviour which changed without naming anything that moved. The third kind of finding is the answer to that: it sends a reader back to the doc whenever the code under it has moved on, and the reader is the one who notices. `npm test` runs the first two kinds against the repository, so a dead path or name fails the suite the day it is introduced rather than waiting for the weekly pass.

#### Pull requests

It is extra to the in-app proposal, never instead of it: whatever happens to the push, the gap ends `proposed` and its summary carries one line saying either the pull request's address or why there is none.

The branch is cut from the remote's default branch as last fetched, and the docs diff is applied on top (`Improver.docsPr`). It is not cut from the checkout. The checkout's HEAD and the run's baseline snapshot can both hold work that has not been pushed, and a docs pull request must not be what publishes it. The cost is that a change which does not apply to what GitHub has is not pushed at all, with the reason given: push the branch first.

A test pushes to a real bare repository and asserts the pushed branch differs from the remote's default branch by the one doc and does not contain an unpushed commit.

Pushing leaves the machine, so it goes through the consent seam as its own kind, `push-docs`, asked every time and only once the diff is known to apply. No window means no push. The commit uses the user's git identity, not the improver's.

Not exercised against GitHub: the test replaces the step that opens the pull request, so `gh pr create` itself has never run from here.

### Improvement trial

An applied improvement is on trial for `TRIAL_MS` (ten minutes of the app staying up). The patch is kept in `<userData>/improve-trial.json`; `Improver.bootCheck()` runs at start-up, and a start that finds an earlier start under the same change with neither a clean quit nor a passed trial reverses the patch (`git apply -R`), marks the gap failed, rebuilds and tells the user. A change whose rebuild fails is reversed at once. A normal quit during the trial is neither a crash nor proof, so the trial carries on.

Only for a checkout the app runs from: a packaged app keeps running its installed build, so its restarts say nothing about the change. What this cannot catch is a change that breaks the app before `bootCheck` runs; that needs a supervisor outside the process, which Asgard does not have.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-self-improvement-history.md), moved out of this doc on 2026-12-02.
