# Shared tree: what went wrong

- **A partial-hunk stage put a hunk in the wrong place.** `git apply --cached --unidiff-zero` with only some hunks of a file placed one of them at a stale line number, inside another definition. The commit did not compile on its own while the working tree was fine, so nothing noticed until the next commit was checked alone. Do not stage that way. Build the index blob from HEAD plus your hunks (`git hash-object -w`, `git update-index --cacheinfo`) and type-check a `git checkout-index` snapshot.
- **A failed `git add` staged nothing, silently.** One path in the list no longer existed, the whole command failed, and its error was discarded; the commit then carried only what a later `git add -u` had picked up. Read the result of every `git add`, and look at `git diff --cached --stat` before committing.
- **The improver applied a change with a three-way merge and reset uncommitted files.** Fixed in the app (a checked plain apply only), but the lesson stands: uncommitted work in this checkout is at risk while the installed app has self-improvement on `auto`. Commit early, or work in a worktree.
- **The improver's changes arrive uncommitted.** They show up in `git status` with an entry in `CHANGELOG.md`. Run the tests, commit them as their own commit saying where they came from, and do not mix them into yours.
- **A fresh worktree has no ignored folders.** `outputs/installer` is ignored; the doc scan now asks git before calling a missing ignored path dead, but other tools may still expect the folder.
- **`node_modules` in a worktree is a link**, and the ignore rule `node_modules/` does not match a link, so it shows as untracked. Never add it.
- **Formatting a shared file touches the other writer's lines.** Run prettier on the files you own.
- **Test output is long.** Write it to a file and search it for the failure lines.
