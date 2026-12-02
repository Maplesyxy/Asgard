---
name: reinstall
description: Use when the user asks to rebuild, install or reinstall Asgard, or when a change has to reach the app they are running. Builds the installer, keeps the previous one, swaps /Applications/Asgard.app and checks the new bundle.
---

# Reinstall Asgard

Replacing the app quits the one the user is running. Do it when they asked for it, not as a side effect.

## Workflow

1. Check the tree: `git status --porcelain`. Build from a clean `master`, or say what is uncommitted.
2. Keep the previous installer: copy `outputs/installer/Asgard-<version>-arm64.dmg` to a name with the time in it.
3. Build in the background (it takes several minutes): `npm run dist`. Node 22.
4. Ask the app to quit and wait until it has. If it is still running after 25 seconds, stop and say so; do not kill it.
5. Move the old `/Applications/Asgard.app` aside, copy the new one from `outputs/installer/mac-arm64/` with `ditto`, and open it.
6. Verify: the process is up after ten seconds, the bundle's `app.asar` has the new build time, and a string that only the new code contains is in it.
7. Report the build time, what was verified and what was not (nobody looked at a screen).

The commands, and the things that went wrong before, are in [references/commands.md](references/commands.md).
