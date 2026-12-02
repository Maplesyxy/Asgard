---
name: live-check
description: Use when a step says "exercise in the built app", "run it for real" or "live", or when a change needs proof beyond scripted tests. Drives the built app on a scratch profile with real turns on the free pool model, at no cost and without touching the user's data.
---

# Live check on a scratch profile

Never test against the real data folder (`~/Library/Application Support/Asgard`). Read it only as a read-only copy.

## Workflow

1. Build: `npm run build` (background).
2. Launch the built app with `_electron` from `playwright-core`, with `ASGARD_USER_DATA` set to a new temporary folder.
3. Replace `dialog.showMessageBox` from `app.evaluate` with a function that records what it was asked and returns the answer the check needs. Consent prompts are native dialogs; nothing else can answer them.
4. Send turns through the bridge from the page: `window.asgard.send({ sessionId, text, route: "pool", highStakes: false, checks: { format: "text", requiredText: [] } })`.
5. Read the result: the reply, `meta.model`, `meta.actions`, and the recorded dialogs.
6. Kill the process (`app.process().kill("SIGKILL")`); do not call `app.close()`. Delete the scratch folder.
7. Write up what ran, on which model, on which date, and what did not run.

What can and cannot be checked this way, and the script shape, are in [references/notes.md](references/notes.md).
