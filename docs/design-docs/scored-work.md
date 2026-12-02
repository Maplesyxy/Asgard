---
description: Objectives, attempts as rows, checkpoints of the working folder, the rendered record, the done-gate and the step back
covers: [src/main/attempts.ts, src/main/checkpoint.ts, src/main/engine.ts, src/main/store.ts]
tests: yes; checkpoint tests run real git, climb tests run real commands in a scratch folder
live: never
reviewed: 2026-12-02
---
# Scored work

Code: src/main/attempts.ts (pure), src/main/checkpoint.ts, src/main/engine.ts (`objectiveTool`, `attemptTool`, `measure`, `dropRounds`), src/main/store.ts (`objectives`, `attempts`).

## Rules

- The harness runs the scoring command and reads the score; a model never reports one. Test: "the harness measures the baseline itself and records it as attempt #0".
- An attempt is a row of strict, capped fields, and code decides what of the record reaches a prompt. Test: "the record stays short however many attempts there are, and no field passes its cap".
- When an attempt closes, its tool rounds leave the request and are filed. Test: "an attempt is scored by the harness, and when it closes its rounds leave the request and are filed".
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

### Objective and attempts

`objective` sets, once per conversation, what is optimised and the command that measures it. The harness runs that command through `runCommand` (so every consent gate a command has applies) and reads the score with `parseScore`: the last match of a `score: <number>` style line, or of the objective's own pattern. With neither, the command is a check that passes or fails by exit code. The state it measured becomes attempt #0, the baseline.

`attempt` has four actions. `begin` records a hypothesis before anything changes, which is the pre-registration `experiment` already asks for. `score` has the harness measure again and close the attempt as `improved`, `worse` or `failed`. `abandon` closes one that is not worth scoring. `restore` puts the folder back to the best attempt, or a named one.

The model writes two fields, both cut to 200 characters: the hypothesis, and one line on why an attempt did not work. That line is given on the next `begin` (`learned`), because the outcome is not known before the score exists and a separate call would cost a round trip per attempt. The harness writes everything else: the score, the status, a failure signature, the two checkpoint trees, the size of the diff and where the rounds were filed.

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

### The done-gate

`doneGate` is a deterministic check beside the citation check. Each command a turn runs is recorded with the folder's tree before and after it. An answer that claims success fails the gate when files changed and nothing was run after the last change, or when the last command run for its result failed and the answer does not say so. A failed gate buys one revision, like any deterministic check, and the revision is held to every command of the turn.

It checks the claim, not the work: an answer that says what was not verified passes. Commands that only look (`grep`, `ls`, `diff`) neither count as a check nor fail one by exiting non-zero. The wording match is a heuristic and is tracked as debt.

### The step back

`loopHints` catches the same call three times. It does not catch three different patches ending in the same failure, which is what tunnel vision looks like. `stuck` counts the distinct states of the folder a failure signature has survived. At three, the next request carries `tool_choice: none` and a reminder to state the cause, what would refute it, and one approach that does not share the assumption. That reply is appended as part of the work and the loop continues with tools.

## History

- Nothing dated has been recorded for this domain yet.
