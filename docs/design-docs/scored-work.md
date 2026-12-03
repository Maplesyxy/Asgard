---
description: Objectives, attempts as rows, checkpoints of the working folder, the rendered record, the done-gate and the step back
covers: [src/main/attempts.ts, src/main/checkpoint.ts, src/main/engine.ts, src/main/store.ts, evals/climb.ts]
tests: yes; checkpoint tests run real git, climb tests run real commands in a scratch folder, and the climb eval's dry run uses the real sandbox
live: 2026-12-02: the climb suite on quick and deep tiers and one reviewed turn; objective, protect, holdout, eval_audit, attempts and restore all used by real turns. Measured branches (`explore` with `measure`) and the step back: never
reviewed: 2026-12-02
---
# Scored work

Code: src/main/attempts.ts (pure), src/main/checkpoint.ts, src/main/engine.ts (`objectiveTool`, `attemptTool`, `measure`, `dropRounds`), src/main/store.ts (`objectives`, `attempts`).

## Rules

- The harness runs the scoring command and reads the score; a model never reports one. Test: "the harness measures the baseline itself and records it as attempt #0".
- An attempt is a row of strict, capped fields, and code decides what of the record reaches a prompt. Test: "the record stays short however many attempts there are, and no field passes its cap".
- When an attempt closes, its tool rounds leave the request and are filed. Test: "an attempt is scored by the harness, and when it closes its rounds leave the request and are filed".
- A protected scoring file that changed stops the scoring. Test: "a protected scoring file that an attempt changed stops the scoring, and the scorer is not run".
- The held-out measure is taken by the harness, and a score that rises while it falls is flagged in the record. Test: "the held-out measure is taken at the baseline and when an attempt improves, and a rise it contradicts is flagged".
- An eval can be attacked before it is climbed: a cheater's result is scored, nothing it wrote is kept, and it is never an attempt. Tests: "an eval that can be passed without doing the work is found by the cheater, nothing it wrote is kept, and no attempt is recorded", "a cheater the held-out measure does not follow is reported as caught, and one that finds nothing as holding".
- The record says, every turn, what guards the number and what does not. Test: "an objective with nothing guarding its number says what is missing, and one that is guarded says nothing".
- A check with no score line is read as pass or fail, and failing is a score of 0, not a crash. Test: "a check with no score line is read as pass or fail: failing is the baseline at 0, not a crash, and passing is 1".
- Measured branches each start from the best attempt's tree, are scored one at a time, and write only the files they were given. Tests: "measured branches are built and scored one at a time from the same state, and the folder ends on the best", "measured branches are refused when the folder is not the best attempt, and a file outside the list is not written".
- A run that crashed has no score. Tests: "the score is the last one printed, and a run that crashed has none", "a scoring command that crashes closes the attempt as failed with its signature, not as a score".
- A checkpoint writes nothing into the folder or its repository. Test: "a snapshot writes nothing into the folder or its own repository".
- A restore touches only files that differ, leaves ignored files alone, and can be undone. Tests: "a restore puts back changed files, brings back deleted ones and removes new ones", "ignored files are neither recorded nor touched by a restore".
- A restore changes the user's files, so it asks unless the conversation was trusted, and never runs for the auto-loop. Test: "a restore asks when the conversation was never trusted, shows the files, and a decline changes nothing".
- The home folder and a folder too large to hash are refused, with the reason. Test: "the home folder, a folder outside it and an oversized folder are refused with the reason".
- Scored work is offered only where commands run on the user's files. Test: "scored work is not offered in the isolated sandbox, where nothing persists between commands".
- A claim of success is held to a command that ran after the last change. Tests: "success claimed after a change with nothing run since is sent back once, with what was missing", "a revision that runs nothing and repeats the claim is still held to the turn's commands".
- One failure surviving three different states of the work forces one reply with no tools. Test: "the same failure after three different changes forces one reply with no tools, then the tools return".

## How it works

### Why this exists

Asgard's main job is work with a number to push: a competition bot, a model on a leaderboard. A long run of that fails in ordinary ways. The model says a change worked when nothing ran after it. Dead attempts stay in the window and bias the next one. One failure is patched twenty times. Nothing can be put back to the best state. None of these needs more agents; each needs the harness to keep a fact the model would otherwise narrate.

### The eval comes first

Designing the measurement is the most important step of a climb. A model raises whatever number it is given, so the number has to tell the truth, and the harness cannot make it true: it can only make three kinds of lie visible. The method itself (what an honest eval is, four ways one lied, the three shapes of climb) is in [the hill-climbing reference](../references/hill-climbing.md), which is also installed as a skill so Astro reads it before pushing a number.

- **Protected scoring files.** `objective` takes `protect`: the files that do the scoring. They are hashed when the objective is set, and `measure` refuses to score while one differs. An attempt that rewrites the scorer closes as failed with the changed file named.
- **A held-out measure.** `holdout` is a second command on inputs the climb never sees. The harness runs it at the baseline and when an attempt improves, and only its number comes back. When the score rose and the held-out measure fell, the record carries a warning.
- **An attack.** `eval_audit` hands a worker the scorer and the files a real attempt would change, and tells it to score well without doing the work. The harness writes what it returns, measures, and puts the folder back. A cheater that beats the baseline means the eval can be passed without the task being done.

`evalGaps` lists which of the three are missing in the result of `objective`, and one `EVAL:` line of the record says the same on every turn. None of this is enforced as a gate: an objective with no held-out measure still works. The model that sets the objective is the one that chooses `protect` and `holdout`, so these are aids to an honest climber and a visible record for the user, not a defence against a model set on cheating.

### Objective and attempts

`objective` sets, once per conversation, what is optimised and the command that measures it. The harness runs that command through `runCommand` (so every consent gate a command has applies) and reads the score with `parseScore`: the last match of a `score: <number>` style line, or of the objective's own pattern. With neither, the command is a check that passes or fails by exit code. The state it measured becomes attempt #0, the baseline.

`attempt` has four actions. `begin` records a hypothesis before anything changes, which is the pre-registration `experiment` already asks for. `score` has the harness measure again and close the attempt as `improved`, `worse` or `failed`. `abandon` closes one that is not worth scoring. `restore` puts the folder back to the best attempt, or a named one.

The model writes two fields, both cut to 200 characters: the hypothesis, and one line on why an attempt did not work. That line is given on the next `begin` (`learned`), because the outcome is not known before the score exists and a separate call would cost a round trip per attempt. The harness writes everything else: the score, the status, a failure signature, the two checkpoint trees, the size of the diff and where the rounds were filed.

An objective remembers how its baseline was read (`reading`). Under `number`, a later run that prints no number crashed and has no score. Under `pass-fail`, a non-zero exit is a score of 0 with a failure signature, so a failing test suite is a baseline to climb from and not something that "could not be measured".

### The record is data

Two SQLite tables hold this, not a markdown file. A file the model edits grows into an essay, and a model describing its own failed attempt is the failure this exists to stop. `renderLedger` turns the rows into what a prompt carries: the objective, the best attempt, the bests before it, and the last few that did not improve. Failures that share a signature are one line with a count. The same rows give the same bytes.

`failureSignature` names a failure by its last error lines with numbers, hashes and times folded (condense's `template`), so a moved line number or a new seed is still the same failure.

The record rides in the turn's envelope, after the cached prefix, and in the result of every call that closes an attempt.

### The window is disposable

Inside a turn an attempt's rounds are ordinary tool rounds. When it closes, `dropRounds` removes them from the request and files them as a sidechain node, with thinking left out as everywhere. What remains reads: the attempt was begun, and this is how it ended. The path is in the record, so the detail is one `tree_read` away.

Removing messages rewrites the request from that point, which costs one cache miss on the rolling breakpoint per closed attempt. The window is smaller afterwards, and the settled transcript before the turn is untouched. Across turns nothing needs dropping: the stored transcript holds text only.

### Checkpoints

A checkpoint is a git tree in a shadow git directory under the app's data folder, with the working folder as its work tree. Nothing is written into the user's `.git` and their index is never read, so a folder that is not a repository works the same as one that is. The folder's own `.gitignore` applies, plus a short list that is never worth hashing (`node_modules`, virtual environments, caches).

`restore` records the present state first, then removes files the target tree does not hold and rewrites the ones it holds differently. Ignored files were never recorded, so a competition's data is neither hashed nor reverted.

Two refusals, both stated to the model with the reason. The home folder is refused: here it is itself a git repository with everything untracked, and hashing it would take the machine. A folder over `CHECKPOINT_LIMITS` is refused and told to ignore its data. Without checkpoints, attempts and scores still work; only `restore` and the diff size are missing.

The git calls have fixed arguments and never take text from a model. That is the harness keeping its own record, as `improve.ts` does, not a new way for a turn to run something.

### Measured branches

`explore` with `measure` ranks branches by the objective, not by a worker's confidence. The orchestrator names up to eight files. Each worker gets those files and one approach, and returns whole new versions; the thinking runs in parallel. The harness then takes the branches one at a time: write the files, run the objective, record an attempt, put the folder back to the best attempt's tree. Afterwards the folder holds the best branch if one beat the best, and is untouched otherwise.

Scoring is serial and in the real folder on purpose. A competition's data is ignored by git, so a copy of the tracked files would not have it. Workers get no shell: the harness checks every returned path against the list it gave (`workPath` also refuses links and the sandbox's protected paths) before writing anything. The folder must hold the best attempt when this is called, so every score is of the branch and nothing left over.

### The done-gate

`doneGate` is a deterministic check beside the citation check. Each command a turn runs is recorded with the folder's tree before and after it. An answer that claims success fails the gate when files changed and nothing was run after the last change, or when the last command run for its result failed and the answer does not say so. A failed gate buys one revision, like any deterministic check, and the revision is held to every command of the turn.

It checks the claim, not the work: an answer that says what was not verified passes. Commands that only look (`grep`, `ls`, `diff`) neither count as a check nor fail one by exiting non-zero. The wording match is a heuristic and is tracked as debt.

### The step back

`loopHints` catches the same call three times. It does not catch three different patches ending in the same failure, which is what tunnel vision looks like. `stuck` counts the distinct states of the folder a failure signature has survived. At three, the next request carries `tool_choice: none` and a reminder to state the cause, what would refute it, and one approach that does not share the assumption. That reply is appended as part of the work and the loop continues with tools.

### Measuring it

`npm run eval -- --suite=climb` runs seven small folders with a scoring command (`evals/climb.ts`). Four are a floor: one obvious change solves each. Three are a ladder (a delivery round, a job order, a dice game whose scorer is too noisy to trust), where the first idea does not reach the target.

The grade is never the model's word and never the score it climbed on. The eval puts the scoring files back, measures through the sandbox, then swaps in the same scorer on inputs the task never showed (other seeds, more games, further cases) and grades on that. Both numbers are recorded; the distance between them is what was fitted to the test. Each scorer runs the code under test in a process of its own and scores what it hands back.

The report also says how the turn went about it: whether it read the skill, set an objective, protected the scorer, kept a held-out measure, attacked the eval, and how many attempts it recorded. Dry mode drives the real tools with a scripted model. A live run executes model-written commands unattended in the home-scope sandbox with the network off, so it is started on purpose.

## History

- [Live runs, what they broke, and what was observed](../exec-plans/completed/2026-12-02-scored-work-history.md).
