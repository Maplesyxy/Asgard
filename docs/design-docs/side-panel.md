---
description: Cards in the conversation, the side bar's Pinned and Projects sections, chat-list run status, the panel, versions, opening while a reply is written, pop-out and download
covers: [src/renderer/main.tsx, src/renderer/style.css, src/main/index.ts]
tests: no
live: built app on a scratch profile 2026-12-01; chat-list status, self-opening, download and pop-out not verified
reviewed: 2026-12-06
---

# Side panel

Code: src/renderer/main.tsx (`CodeBlock`, `ArtifactPanel`, `VersionSlider`, `SavedNotes`, `fences`), src/renderer/style.css, src/main/index.ts (the `saveText` and `popOut` handlers).

## Rules

- A page or drawing is previewed in a frame with an empty sandbox, so nothing in it runs. Test: `npm run test:ui`, the split-view check.
- The pop-out window runs no scripts and loads nothing from the network. (no test)
- Download writes one file, to the place the user picks in the system dialog. (no test)
- The chat list shows a spinner beside a chat while its turn runs, and a tick once it finishes if another chat was on screen; opening the chat clears the tick. A project's row shows the spinner while any of its chats runs. Test: `npm run test:ui`, the chat status check.
- The side bar lists projects in their own section, and only folders the user made: `/projects/general`, where a chat with no project keeps its notes, is not listed. A project is made with the section's + button. Clicking a project shows only its chats, and a new chat made then belongs to it. Test: `npm run test:ui`, the project check.
- Removing a project keeps its chats, which become plain chats, and moves its plan and notes to `/archive`. Test: "removing a project keeps its chats and archives its notes".
- A chat or a project can be pinned; pinned items are listed in a Pinned section above Projects and nowhere else, and a pinned chat stays listed however old it is. Test: "a chat or a project can be pinned and unpinned, and nothing else can".
- Each conversation keeps its own open items and its own active one. Test: `npm run test:ui`, the rail check.
- Versions are offered only for a block that names its own file. Test: `npm run test:ui`, the version slider check.
- A block opened while it is being written keeps one tab when the reply ends. (no test: no streamed reply is driven)

## How it works

### What it is

Something a reply made that is worth looking at on its own opens beside the conversation: a code block of `ARTIFACT_LINES` lines or more, any HTML, SVG or Markdown block, and a note the reply saved to memory. Each conversation keeps its own open items, so switching chats switches the panel and coming back finds it as it was.

What was picked, and what it replaced:

| Decision                       | Picked                                                                                                  | Not picked                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| How it opens                   | Beside the chat, which narrows                                                                          | A sheet floating over the chat          |
| Width                          | Dragged from its left edge, catching at a third, half and two thirds of the window; double-click resets | Fixed                                   |
| Tabs                           | A rail of icons down the panel's left edge                                                              | Named tabs along the top                |
| In the conversation            | A card with a small picture of the thing; the whole card opens it                                       | The code with an Open button            |
| Header                         | Icons, with Download, Pop out and the close actions in a More menu                                      | Buttons with words                      |
| Earlier versions               | A slider that marks the lines that changed                                                              | A version menu                          |
| Code and preview               | Both at once, with a divider that drags                                                                 | A Preview/Code switch                   |
| Saved notes                    | One count that fans out into chips                                                                      | Every note as a chip                    |
| Hiding                         | Gone, with a Reopen button                                                                              | A strip of icons on the edge            |
| The one thing only Asgard does | The panel opens itself while a long block is being written                                              | A line from the panel back to its reply |

### How the parts work

**Cards.** `CodeBlock` shows a short block as code with a Copy button, and anything worth a panel as a card. A page or drawing is pictured in a frame with an empty sandbox; code is pictured as its first lines.

**Versions.** A block whose first line is a comment naming a file is that file. `fences` reads every reply in the conversation, and the blocks naming the same file are its versions, oldest first. The slider appears when there are two or more. A line counts as changed when the version before it has no identical line, which is crude (a moved line is not marked, a repeated one may be missed) and cheap.

**Opening itself.** While a reply streams, `fences` is run over the text so far, including a block that is not closed yet. When a block passes `ARTIFACT_LINES` it is opened once, under an id made from its position in the reply, and filled in as lines arrive. Closing it while it is being written keeps it closed. When the reply ends those tabs take the ids their blocks have in the stored conversation, so opening the card finds the same tab.

**Model output stays untrusted.** The preview frame has an empty sandbox: no scripts, forms or navigation. The pop-out window is held to the same: scripts are off, there is no preload, navigation and new windows are refused, and it runs in a session of its own that cancels every request that is not the page itself, so a page cannot fetch anything. Download writes one file, to the place the user picks in the system's save dialog; the page never names a path.

### What is not verified

Not driven: the panel opening itself during a real streamed reply, Download through the system dialog, and the pop-out window.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-side-panel-history.md), moved out of this doc on 2026-12-02.
