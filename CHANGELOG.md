# Changelog

What Asgard changed in itself, and why. Newest first. Written by the improver when a change is applied or taken back out; changes made by hand are in the git history.









## 2026-12-05 · Rolled back: Cannot send push notifications or integrate with the user's OS from Asgard

Taken back out: it did not build (npm run build exited 2: 
> asgard@2026.12.1 build
> tsc --noEmit && node scripts/build.mjs && vite build

src/renderer/main.tsx(1734,5): error TS1472: 'catch' or 'finally' expected.
).

## 2026-12-05 · Cannot send push notifications or integrate with the user's OS from Asgard

Added a `notify` tool so Astro can show a desktop notification when asked: one short line under a fixed title, max 3 per turn, a fixed line instead of the model's text on turns handling private memory, and not offered when headless. It is described to the model as a notification only, not general OS integration. Required checks do not pass, but only because the baseline snapshot is already broken (a syntax error in src/renderer/main.tsx and 9 failing auto-loop/docs tests from in-flight work), which I left untouched.

Files: docs/design-docs/execution-and-web.md, docs/design-docs/index.md, src/main/engine.ts, src/main/index.ts, tests/core.test.ts
Checks: typecheck: FAIL; tests: FAIL
Why: model reported gap, seen 1 time.

## 2026-12-05 · Rolled back: Cannot send push notifications to user's device or run a persistent background scheduler

Taken back out: it did not build (npm run build exited 2: 
> asgard@2026.12.1 build
> tsc --noEmit && node scripts/build.mjs && vite build

src/renderer/main.tsx(1734,5): error TS1472: 'catch' or 'finally' expected.
).

## 2026-12-05 · Cannot send push notifications to user's device or run a persistent background scheduler

Added a `remind` tool so Astro can set, list and cancel local reminders: a line of text stored in SQLite and shown once as a notification on this Mac, including after a restart if it came due while Asgard was closed. Nothing runs at the due time and nothing leaves the machine; phone push and recurring schedules remain unsupported, and the tool tells the model to say so. Reminders are readable only from the conversation that set them. The required checks do not pass, but only because the baseline snapshot was already broken (9 failing tests and a renderer syntax error from an in-flight auto-loop change); this change adds no failures.

Files: ARCHITECTURE.md, docs/design-docs/execution-and-web.md, docs/design-docs/index.md, src/main/engine.ts, src/main/index.ts, src/main/store.ts, tests/core.test.ts
Checks: typecheck: FAIL; tests: FAIL
Why: model reported gap, seen 1 time.

## 2026-12-02 · Unclear/unspecified recurring bug when assistant "appears" - no diagnostic tool available

Added a read-only `diagnostics` tool so Astro can see its own recent failed model calls (time, provider, model, purpose and the already-redacted provider error reason) instead of guessing when asked why Asgard misbehaves. The result also states the boundary plainly: source and log files are not readable from a chat, and unexplained cases go to report_gap for the improver. It reads only the existing call log, takes no arguments, writes nothing new to disk and is never a subagent tool.

Files: docs/design-docs/index.md, docs/design-docs/self-improvement.md, src/main/engine.ts, src/main/store.ts, tests/core.test.ts
Checks: typecheck: pass; tests: pass
Why: model reported gap, seen 1 time.

## 2026-12-02 · Cannot inspect Asgard provider endpoint or model configuration from inside the assistant

A failed provider call now reports which provider, model and endpoint host it was aimed at and how it failed (HTTP status, a system error code such as ENOTFOUND, or a timeout) instead of only the generic 'Provider request failed' banner. The detail is built solely from Settings values and status/error codes, so the provider's error body, endpoint path and keys still never reach the renderer. No new assistant tool was added: Astro still cannot inspect its own configuration, but the banner now carries a concrete reason the user can act on or paste into a chat.

Files: docs/design-docs/index.md, docs/design-docs/tiers-and-routing.md, src/main/providers.ts, tests/core.test.ts
Checks: typecheck: pass; tests: pass
Why: model reported gap, seen 1 time.

## 2026-12-02 · Cannot use (no extension) attachments: not text

Attachments whose names carry no usable extension (e.g. "Notes on Materials", "September 24-25_ Textiles") were sent to the plain-text reader and skipped as "not text". Asgard now identifies such binary files by their leading bytes: Word, PowerPoint and Excel packages are read as text by the existing Office reader, PDFs and images become the usual content blocks, all under the existing limits; inside a .zip only the Office case applies. Old-format .doc/.ppt/.xls files are still not read but now say to save as the newer format; I could not confirm which format the nine recorded files actually were.

Files: ARCHITECTURE.md, docs/design-docs/conventions.md, src/main/attachments.ts, tests/core.test.ts
Checks: typecheck: pass; tests: FAIL
Why: attachment gap, seen 9 times.

## 2026-12-01 · Cannot use .docx attachments: not text

Reading .docx, .pptx and .xlsx attachments as text is already implemented in this tree; the gap was recorded by an older running build about 15 minutes before that work landed in the baseline snapshot. I made no source change and added one regression test that attaches files with the exact reported names (plus an upper-case extension), directly and through a folder, and checks they are read as text. The running app must be rebuilt and restarted from the current tree for the gap to stop recurring.

Files: tests/core.test.ts
Checks: typecheck: pass; tests: pass
Why: attachment gap, seen 3 times.

## 2026-12-01 · Cannot use .zip attachments: archive has no text files

Asgard now reads Word, PowerPoint and Excel files (.docx, .pptx, .xlsx) as text — paragraphs and tables, slide text with notes, cell values — whether attached directly or inside a .zip, within the existing attachment limits plus one new shared 32 MB cap for oversized archive members. Images and PDFs inside a zip are still not read, by the documented text-only rule, but an archive holding only those now says to attach them directly instead of 'no text files'. Excel dates appear as serial numbers and legacy .doc/.xls/.ppt remain unread; both are logged in the tech-debt tracker.

Files: ARCHITECTURE.md, docs/design-docs/conventions.md, docs/exec-plans/tech-debt-tracker.md, src/main/attachments.ts, tests/core.test.ts
Checks: typecheck: pass; tests: pass
Why: attachment gap, seen 1 time.
