# Hill climbing: a measured score, checkpoints and an attempt ledger (2026-12-02)

> Status: **active**. Steps 1 to 3 are built and tested on branch `attempts`; none of it has been run by a real model.

## Goal

Asgard's main job is optimisation-shaped work: a competition bot, a Kaggle model, anything with a number to push. A long run of that kind fails in boring ways, and the harness has no answer to them yet:

- the model says a change worked when nothing was run after the change;
- dead attempts stay in the window and bias the next one;
- the same failure is patched twenty times;
- nothing can be rolled back to the best state so far.

When this is done a conversation can hold an objective (a command that prints a score), every attempt is a row of strict fields written mostly by the harness, the workspace can be returned to the best attempt, and the prompt carries a short rendered ledger instead of the raw history of each attempt.

## Approach

Mutable run state is data, not prose. Two SQLite tables (`objectives`, `attempts`) hold it, and code renders what the model sees: the current best, the top few by score and the last few failures, grouped by failure signature. The model writes two capped fields (a hypothesis before the attempt, one line on why the last one failed); the score, the status, the failure signature, the checkpoint and the diff size are written by the harness from the command it ran.

Checkpoints are trees in a shadow git directory under the app's data folder, with the workspace as work tree, so nothing is ever written into the user's own `.git`. A restore changes the user's files and so goes through the same folder trust as a command.

Considered and not chosen: `git stash create` in the user's repository (misses untracked files, writes into their object store, and needs the workspace to be a repository); a markdown ledger the model edits (it grows into an essay); letting the model write the outcome (a model narrating its own failed attempt is the failure this exists to stop); worktrees for parallel attempts (ignored data files, which is where a competition's data lives, would be missing from each copy).

## Steps

- [x] 1. `src/main/checkpoint.ts`: snapshot, diff size and restore in a shadow git directory, with guards on the home folder and on size. Verified by `tests/checkpoint.test.ts` (5 tests against real git, 2026-12-02).
- [x] 2. Done-gate: a deterministic check that fails an answer claiming success when the last command failed, or when files changed and nothing was run afterwards. Verified by `tests/attempts.test.ts` (the gate alone) and three scripted turns in `tests/climb.test.ts`, 2026-12-02.
- [x] 3. `objective` and `attempt` tools, the two tables, the rendered ledger in the turn's envelope, the attempt's raw rounds dropped from the window when it closes, and a no-progress detector that forces one round of reasoning. Verified by `tests/climb.test.ts` (scripted model, real commands and real checkpoints in a scratch folder), 2026-12-02. `npm test`: 384 pass.
- [ ] 4. `explore` with `measure`: each branch returns files, the harness applies them one at a time, runs the objective and records an attempt, so branches are ranked by a measured score.
- [ ] 5. A climb suite in `evals/` (tasks with a score command), graded by the score the eval measures itself.
- [ ] 6. Plan progress as data: `docs/exec-plans/plans.json` rendered by `npm run docs`.

## Decision log

- 2026-12-02: shadow git directory rather than the user's repository. The home folder here is itself a git repository with everything untracked, so "is it a repository" is the wrong question and `add -A` there would hash the whole home directory; the workspace is refused when it is the home folder, and when it holds more than `CHECKPOINT_LIMITS` allows.
- 2026-12-02: why-it-failed is given on the next `begin` (`learned`) or on `abandon`, not on `score`. The model cannot know the outcome before the score exists, and a separate call to annotate costs a round trip per attempt.
- 2026-12-02: a failed attempt is not restored automatically. Building on a worse state is sometimes right; the result of `score` says the workspace still holds the attempt and how to return to the best.
- 2026-12-02: measured branches run one at a time in the real workspace. Parallel copies would not hold ignored data.

- 2026-12-02: the record first listed a measured-but-worse attempt under "next best" by score, which dropped its reason and read as a recommendation. A test of the next turn's envelope caught it. Now only attempts that were the best when scored are listed as earlier bests; anything else measured is under "did not improve" with its reason.
- 2026-12-02: the failure signature first matched `error` as a whole word and so missed `KeyError`, naming a Python failure by its traceback header. Caught by the step-back test.
- 2026-12-02: the scoring run is reported to the done-gate as a command of the turn. Without that, a turn that changed a file and then scored it through `attempt` would have been told nothing ran after the change.

## Verification

Run: `npm test` (384 pass, 2026-12-02), `npx tsc --noEmit`, `npx prettier --check src tests`. The checkpoint tests use real git; the climb tests run real shell commands in a scratch folder with a scripted model.

Not run: anything with a real model. The executor in the climb tests is a plain shell, so the sandbox profile was not exercised with git's shadow directory in play (the harness's git calls do not go through the sandbox).

## Left open

To be filled as steps land.
