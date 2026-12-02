# Self-improvement: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/self-improvement.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## Self-improvement

- The tool description already excludes settings the user has turned off, but a model cannot apply that to a tool it was never shown -- a `run` tool that is off is absent, not disabled -- and the first reported gap of this kind (2026-10-26, "cannot run terminal commands") started a coding-agent run over a switch.

## Starting a run, and where the source is

- Until 2026-12-01 those refusals were thrown into a handler that discarded them, so the button did nothing and said nothing.
- An installed app with the setting blank used to have no source folder at all, which is the case the silent refusal was hiding.

## Applying a change

- On 2026-12-01 the first real run did exactly that to a checkout holding a day of uncommitted work, and two files went back to their last commit.

## Supervisor, changelog, and restarting when idle

- Three pieces modelled on prominence-chan's self-update loop, built inside the app rather than as a separate process, at the user's direction (2026-12-01).

## Doc gardening

- The knowledge base rots the same way code does, only more quietly: a function is renamed and the page that explains it goes on saying what used to be true.
- Before 2026-12-02 that made the scan, and the test that runs it over this repository, fail in every fresh worktree.

## Pull requests

- With `docGardenPr` on (Settings > Self-improvement, off by default; added 2026-12-01 at the user's request), a docs change is also pushed to the `origin` remote as a branch named "docs/garden-" plus the gap id, and a pull request is opened with the GitHub CLI (`ghOpenPr`).
