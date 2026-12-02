# The shape of the docs (2026-12-02)

> Status: **completed**. Five changes to how the knowledge base is laid out, asked for by the user after a survey of other harnesses. No behaviour of the app changed.

## Goal

Keep Markdown, change the shape. An agent should find one rule by search, read the rules for the folder it is editing without opening a design doc, and never edit the same fact in two files.

## Why

The user asked whether long Markdown essays were the right way to hold what the harness's agents need. Eleven open-source harness repositories were listed from GitHub on 2026-12-02 (openai/codex, sst/opencode, google-gemini/gemini-cli, All-Hands-AI/OpenHands, cline/cline, block/goose, continuedev/continue, SWE-agent/SWE-agent, anthropics/claude-code, langchain-ai/open_deep_research, Aider-AI/aider). All of them use Markdown. None writes it the way Asgard did:

- Rules sit in small files beside the code they govern (codex: 156 bytes to 2.7 KB each; opencode and gemini-cli: one per package).
- A procedure is a skill: front matter with a name and a line saying when to use it, a numbered workflow of about a kilobyte, and the long reference in a file beside it that is opened only when needed.
- The one body read in full (an OpenHands skill) is a numbered workflow, not prose.

Asgard had 36 files of about 70,000 tokens. The design docs averaged about 1,500 tokens, which is fine, but `conventions.md` was one paragraph of 604 words holding every hard rule, and other docs had single paragraphs of about 650 tokens. A rule could not be found by search, reading one cost the whole doc, and any edit rewrote a paragraph-long line, which is why two sessions kept conflicting in the same docs on 2026-12-01.

## Steps

- [x] Rules beside the code. `src/main/AGENTS.md`, `src/renderer/AGENTS.md`, `src/shared/AGENTS.md` and `tests/AGENTS.md`: one line per rule, each ending with the test that holds it or saying there is none. Verified: two tests (under 60 lines, no dead link, every rule has that ending; every quoted test title exists).
- [x] Every design doc is Rules, How it works, History. Verified: the script that did the split checked that every sentence of each old doc is present word for word in the new doc or its history file, and refused to write otherwise; two tests hold the shape.
- [x] Front matter on every design doc, and the index generated from it by `npm run docs`. The doc-drift scan reads `reviewed` and `covers` from the front matter. Verified: the scan's existing tests with their fixtures moved to front matter; a test runs the generator in check mode.
- [x] The debt tracker and the quality score rendered from `docs/exec-plans/tech-debt.json` and `docs/quality.json`. Verified: the rendered files were compared line for line with the hand-written ones and differ only by the marker lines.
- [x] Three procedures as skills under `.claude/skills/`: reinstall, live-check, shared-tree. Verified: a test for the front matter, the length and the reference links.

## Decision log

- 2026-12-02: **JSON, not YAML, for the two tables.** The project has no YAML parser and this was not worth a dependency. A row is one object; a long cell is one long string.
- 2026-12-02: **History was moved by sentence, mechanically.** A sentence with a date, "used to", "was tried", "exercised live" and the like went to the history file; the rest stayed, re-cut into paragraphs of at most about 110 words. Rewriting sixteen docs by hand would have lost facts nobody would notice were gone. The cost is that a history file reads as a list of findings rather than a story, and a kept paragraph can open with a sentence that used to follow one that moved.
- 2026-12-02: **The rules were written by hand**, from the root file's list, `conventions.md` and the tests. They are the new part, and a test checks that each names a test that exists or says it has none.
- 2026-12-02: **`conventions.md` kept every sentence as a bullet**, grouped by subject, without test names: it is the cross-domain list, and the tests are named where each rule is held.
- 2026-12-02: **A doc with no code of its own covers nothing.** `conventions.md` and `core-beliefs.md` have an empty `covers`, so the drift scan never calls them stale; listing the whole tree would have made them stale every day.
- 2026-12-02: **The doc gardener may edit the nested files.** The scan reads them, so a finding there has to be fixable by a docs-only run. Its path rule now allows an `AGENTS.md` directly inside a folder under `src/` or in `tests/`, and still no code. This is the one change outside the docs and their tests.
- 2026-12-02: **Only `.claude/skills/` is tracked.** The rest of `.claude/` is a session's notes and is ignored.

## Verification

Run on branch `docs-shape`: `npx tsc --noEmit` clean, `npx prettier --check src tests` clean, `npm test` 346 of 346, `npm run docs` reports nothing to write.

Measured: the eighteen design docs were 112,449 characters and are 126,146 (each gained front matter and a Rules section); thirteen history files hold 16,403 characters moved out of them. The longest prose paragraph in a design doc went from 604 words to at most 120. The four nested files are 10,569 characters together, 97 lines.

Not done: no doc was re-read against its code, so no `reviewed` date moved. The rules name tests by title; nothing checks that a named test actually exercises its rule.

## Left open

- A kept paragraph can read abruptly where a dated sentence was lifted out of it. Smooth these when a doc is next reviewed.
- `core-beliefs.md` was left as it was, by design.
