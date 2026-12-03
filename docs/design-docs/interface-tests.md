---
description: The run that opens the built app and drives it; the IPC guard and its tests
covers: [scripts/ui-test.mjs, src/main/ipc.ts, tests/ipc.test.ts]
tests: yes (the guard); the interface run is itself the test
live: scratch profile in the built app, 2026-12-02
reviewed: 2026-12-02
---
# Interface tests

Code: scripts/ui-test.mjs, src/main/ipc.ts, tests/ipc.test.ts.

## Rules

- The interface run uses a scratch profile and never the real data folder. (no test: it is the run itself)
- The bridge is exactly the methods the `API` type declares, and no Node global reaches the page. Test: `npm run test:ui`, the bridge check.
- A call from any page but the app's own is refused before its handler runs. Test: "a call from any other page is refused before its handler runs".
- Arguments that do not match the schema never reach a handler. Test: "arguments that do not match the schema are refused, the handler is not called, and the message names the field".
- A handler's failure reaches the page as a plain message. Test: "a handler's failure reaches the page as a plain message: no SQL, and a provider's message kept".
- In development only the dev server's page is trusted. Test: "in development only the dev server's page is trusted, with or without the trailing slash".

## How it works

### Why there are two kinds

`npm test` never opens a window. It runs the engine against real SQLite and scripted transports, which is the right place for everything a turn does and the wrong place to learn whether the page renders, whether the bridge carries what the page was typed against, or whether a setting is still there after a restart.

`npm run test:ui` is the second kind. It builds, launches the built app with the Electron driver in `playwright-core` on a scratch profile (`ASGARD_USER_DATA` pointed at a temporary folder it deletes afterwards, never the real data), drives it the way a person would, and exits non-zero if any check fails. It needs a display, takes about a minute, and makes no model call. It is not part of `npm test`, because that suite has to run anywhere, including inside an improvement run's worktree with no screen.

### What it checks

| Area | The check |
| --- | --- |
| Bridge | The keys of `window.asgard` are exactly the methods the `API` interface declares, read from src/shared/types.ts at run time, so a method added to one and not the other fails. The page has no `require`, `process` or `ipcRenderer`. |
| IPC validation | Calls with a wrong type, a malformed id and an unknown key are each refused with "Invalid input", from the real page through the real handlers. |
| Settings | All six tabs render at least one card; the five provider cards and the free-pool card render; a changed value is saved, and after the app is ended and started again it is in the store and in the field. |
| Conversation | A transcript written the way the app stores one renders a card for each long, page and drawing block and plain code for a short one. |
| Strain note | It renders, with its reasons, when the last replies carry scores that satisfy `strained`. |
| Side panel | A card opens it; the version slider finds both versions of a named file and marks the changed lines; a page shows code and preview with a divider that drags, and its script does not run; the rail switches items; several notes are one count that fans out; the panel is dragged wider and stops while the conversation still has its minimum; the More menu lists its four actions; hiding leaves a Reopen button. |
| Skill graph button | With the folder setting pointed at nothing it shows its reason and opens no window. With the default folder it opens the graph's page in a second window that has no bridge, or reports why it cannot; which of the two depends on the machine and is printed. |
| Errors | The page raised none of its own. |

### How it seeds a conversation

A reply cannot be produced without a model, so the transcript is written directly. The first run creates a session and two notes through the bridge and is ended; the transcript is then written into that session's `raw` node with the `sqlite3` command, which is where `Store.saveSession` keeps it; the second run opens the same profile. A seeded reply needs a whole `meta` (the verification line formats its token count and fails on a missing one).

Two things about ending the app. Closing it politely raises its own dialog about a chat that is not filed yet and waits for an answer, so the script ends the process instead. And nothing is lost by that: each change is committed to SQLite when it is made, which the restart check then relies on.

### The IPC guard

The check in front of every handler lived inside the entry point, where only a running app could exercise it. It is now `guarded` in src/main/ipc.ts, and the entry point hands it three facts read off the event: the sending frame's address, whether the call came from the main window, and whether that frame is the window's top frame.

`tests/ipc.test.ts` asserts that any other page, the right page in another window, and a frame inside the window are each refused before the handler runs; that arguments which fail the schema never reach the handler; and that a handler's failure reaches the page as a plain message with no SQL in it. The behaviour is unchanged.

### What it does not cover

- Anything that needs a reply being written: the live turn, the panel opening itself while a block streams, stopping a turn.
- Native dialogs: the consent prompts, the save dialog behind Download, the file picker. The pop-out window is not opened.
- Attachments and the composer's switches. (The memory browser opening on the tree and the usage page's totals are covered since 2026-12-02; editing a node and approving a proposal are not.)
- A second platform or a small window. (The dark theme is covered for being applied, remembered and undone, not for how each screen looks in it.)
- It asserts on class names in the page, so renaming one fails the run even when the screen is right.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-interface-tests-history.md), moved out of this doc on 2026-12-02.
