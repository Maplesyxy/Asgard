---
name: shared-tree
description: Use when another session, another agent or the app's own improver may be editing this checkout at the same time, or before any commit when `git status` shows changes you did not make.
---

# Working in a checkout that is shared

Two writers in one working tree lose each other's work. The improver is a third: with self-improvement on `auto`, the installed app patches this checkout by itself.

## Workflow

1. Look first: `git status --porcelain` and `git log --oneline -3`. Anything you did not write belongs to someone.
2. Do your work in a worktree of your own: `git worktree add -b <branch> work/<name> master`, then link `node_modules` into it and create `outputs/installer`.
3. New tests go in a new file listed in `tests/index.ts`. Do not append to `tests/core.test.ts`.
4. Stage by path. Never `git add -A`, never `git add .`.
5. If a file holds someone else's changes as well as yours, do not stage part of it by patch. Say so and agree an order, or build the staged file from HEAD plus your hunks and check that snapshot on its own.
6. Before committing, check the staged tree alone: `git checkout-index -a --prefix=<scratch>/`, then type-check and test there.
7. Merge back by fast-forward when your branch contains `master`; otherwise rebase or merge on your branch first. Remove the worktree and the branch afterwards.
8. Tell the other writer what you committed and which files are free.

What went wrong before, and why each step is there, is in [references/incidents.md](references/incidents.md).
