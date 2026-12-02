# Hill climbing: a measured score, checkpoints and an attempt ledger (2026-12-02)

> Status: **active**. Built and tested; nothing here has been run by a real model yet, which is what the two open steps are.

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

<!-- generated:start steps from docs/exec-plans/plans.json by `npm run docs`; edit the rows, not this list -->
- [x] 1. `src/main/checkpoint.ts`: snapshot, diff size and restore in a shadow git directory, with guards on the home folder and on size. Verified 2026-12-02: `tests/checkpoint.test.ts`, 5 tests against real git; the climb suite's dry run takes checkpoints with the real sandbox running the commands.
- [x] 2. Done-gate: an answer claiming success fails a deterministic check when the last command failed, or when files changed and nothing was run afterwards. Verified 2026-12-02: `tests/attempts.test.ts` (the gate alone) and three scripted turns in `tests/climb.test.ts`.
- [x] 3. `objective` and `attempt` tools, the two tables, the rendered record in the turn's envelope, an attempt's rounds dropped from the request when it closes, and one forced reply with no tools when a failure survives three changes. Verified 2026-12-02: `tests/climb.test.ts`: scripted model, real commands and real checkpoints in a scratch folder.
- [x] 4. `explore` with `measure`: each branch returns files, the harness writes them one branch at a time, runs the objective and records an attempt, so branches are ranked by a measured score. Verified 2026-12-02: Two scripted turns in `tests/climb.test.ts`: both branches start from the baseline tree, the folder ends on the best, and a file outside the list is not written.
- [x] 5. A climb suite in `evals/` (four folders with a scoring command), graded by the score the eval measures itself through the sandbox. Verified 2026-12-02: `npm run eval -- --suite=climb --config=quick`, dry: 4/4, real sandbox and checkpoints, measured 0.5093 to 1, 0.1425 to 0.845, 0.1177 to 0.9559 and 0 to 1 with a scripted model applying the reference change.
- [x] 6. Plan progress as data: `docs/exec-plans/plans.json` rendered into each plan and into PLANS.md by `npm run docs`. Verified 2026-12-02: `npm run docs` writes this list; `tests/plan-steps.test.ts` holds the caps and the evidence rule.
- [ ] 7. Run the climb suite live, quick and deep, and record what the record, the done-gate and the step back did on real turns.
- [ ] 8. One real objective in the installed app (a competition bot or a Kaggle folder), with a restore.
<!-- generated:end steps -->

## Decision log

- 2026-12-02: shadow git directory rather than the user's repository. The home folder here is itself a git repository with everything untracked, so "is it a repository" is the wrong question and `add -A` there would hash the whole home directory; the workspace is refused when it is the home folder, and when it holds more than `CHECKPOINT_LIMITS` allows.
- 2026-12-02: why-it-failed is given on the next `begin` (`learned`) or on `abandon`, not on `score`. The model cannot know the outcome before the score exists, and a separate call to annotate costs a round trip per attempt.
- 2026-12-02: a failed attempt is not restored automatically. Building on a worse state is sometimes right; the result of `score` says the workspace still holds the attempt and how to return to the best.
- 2026-12-02: measured branches run one at a time in the real workspace. Parallel copies would not hold ignored data.
- 2026-12-02: a branch worker returns whole files and the harness writes them. Workers get no shell: a subagent with `run` would be a second thing that executes commands, and the harness can check a returned path against the list it was given before anything is written.
- 2026-12-02: an objective remembers how its baseline was read. Without that, a scoring command that crashed with no score line was indistinguishable from a check that fails, and a failing test suite as a baseline was reported as "could not be measured". Found by the climb suite's fourth task on its first dry run.
- 2026-12-02: the eval's own measurement goes through the sandbox, not a plain shell. By the end of a task the folder holds code a model wrote.
- 2026-12-02: first live run, `--suite=climb --config=quick` on `claude-sonnet-5`: 4/4 reached the target (0.5093 to 1, 0.1425 to 0.845, 0.1177 to 0.9603, 0 to 1), 3 to 5 calls and about $0.01 to $0.04 a task, every answer passed the done-gate. No task set an objective or opened an attempt: each was solved in one go, so the run says the tools stay out of the way of easy work and says nothing about the record, the dropped rounds or the step back. The four tasks are too easy to measure those. Step 7 stays open until the suite has tasks one change cannot finish.

- 2026-12-02: the record first listed a measured-but-worse attempt under "next best" by score, which dropped its reason and read as a recommendation. A test of the next turn's envelope caught it. Now only attempts that were the best when scored are listed as earlier bests; anything else measured is under "did not improve" with its reason.
- 2026-12-02: the failure signature first matched `error` as a whole word and so missed `KeyError`, naming a Python failure by its traceback header. Caught by the step-back test.
- 2026-12-02: the scoring run is reported to the done-gate as a command of the turn. Without that, a turn that changed a file and then scored it through `attempt` would have been told nothing ran after the change.

## Verification

Run on 2026-12-02: `npm test`, `npx tsc --noEmit`, `npx prettier --check src tests`, and `npm run eval -- --suite=climb --config=quick` in dry mode. The checkpoint tests use real git. The climb tests run real shell commands in a scratch folder under a scripted model. The dry eval runs the same tools through the real sandbox, with a scripted model that applies each task's reference change.

Not run: anything with a real model. No live eval (it spends money and runs model-written commands unattended in a home-scope sandbox, so it is started on purpose). Not rebuilt into the installed app.

## Left open

Steps 7 and 8 above. In the debt tracker under Scored work: no live run, the done-gate's word match, nested repositories recorded as links, the checkpoint store never pruned. Older active plans still keep their steps inline; they move to `plans.json` when next touched.
