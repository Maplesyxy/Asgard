# Changelog

What Asgard changed in itself, and why. Newest first. Written by the improver when a change is applied or taken back out; changes made by hand are in the git history.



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
