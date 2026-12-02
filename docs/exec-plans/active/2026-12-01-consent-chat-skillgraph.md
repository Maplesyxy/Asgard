# Web consent under private memory, per-command consent, chats like Claude, the skill graph (2026-12-01)

> Status: **active**. Committed (`77c2873`) and exercised in the built app on 2026-12-02 except for one thing: a fetch on a Claude turn holding private memory, which needs the installed app and its key.

## Goal

Four things the user asked for on 2026-12-01, each a complaint about the running app:

1. A turn that retrieved a private node (a previous session's summary, in the reported case) could not reach the web at all, with Browserbase or without: `fetch_url` and `web_search` threw. The user wants the web to work and to be asked, not refused.
2. Commands should run the way a coding agent runs them: any command, with a prompt before each one that says what will run and what it is for, and a way to stop being asked for the rest of the conversation.
3. New chats start the way they do in Claude: one click, no "project name" dialog, chats stay open, the list is sorted by last activity and grouped by recency, with projects as a filter.
4. The local repo skill graph (`~/Documents/claude_projects/repo-skill-graph`) is part of Asgard: a button opens it, Astro queries it before building, and a repo or website the user points at can be added and curated from inside a chat, with the user asked first.

## Approach

Each is the smallest change that gives the user the decision instead of the engine's refusal, through the one consent seam that already exists (`Engine.approve`). Nothing bypasses it.

- **Web under private memory.** The refusal was right about the risk (the model composes the address, so there is nothing to strip) and wrong about who decides. The address or query is shown verbatim in the prompt, with the private nodes in play named, and the user says yes or no. A locked chat still refuses outright: that lock is the user saying nothing leaves. An approval holds for the rest of the turn so a research turn is not asked per page.
- **Commands.** The trust-once question is replaced by a question per command (`run-command`) that shows the command, the model's stated purpose (a new `purpose` field on the tool) and the reach, with three answers: refuse, run once, run and stop asking for this conversation. The allowlist still skips the prompt; the after-a-web-page prompt is unchanged and always asks; the auto-loop still cannot run on the user's files.
- **Chats.** The dialog is gone. "New chat" opens a chat in the current project (the last one used, remembered per machine); an empty chat is reused rather than duplicated; the previous chat is left open, which the quit path already compacts. The topbar project chip becomes a picker that applies to an empty chat. The list is sorted by last message and grouped Today / Yesterday / Previous 7 days / Previous 30 days / month, with project chips as a filter.
- **Skill graph.** A new `src/main/skillgraph.ts` runs the graph's own Python tools (`query.py`, `add_repo.py`, `add_website.py`, `build_graph.py`) through the executor in `home` scope with code-built arguments; it is not a shell for the model. `skill_graph` is offered as a tool when the graph folder and its venv exist. `query` runs without asking (local, no network). `add_repo` asks (it fetches with `gh`, clones and scans), `add_website` asks, and `curate` asks when it would set a verdict that makes the entry recommendable, showing the fields. The model is told in the system prompt to query before non-trivial builds and to offer an add when the user points at a repo or site, never to add unasked. The graph page opens in its own sandboxed window from the rail.

Not chosen: a separate consent kind per fetch with no per-turn memory (ten prompts for one research turn); running the graph tools with a bare `spawn` outside the executor (a second thing in Asgard that runs processes); auto-adding to the graph without asking (the user's standing instruction is to ask every time).

## Steps

- [x] `ConsentRequest` kinds `web-private`, `skill-graph-add`, `skill-graph-curate`; `Consent` answer type (`boolean | "always"`); `skillGraphDir` setting; `openSkillGraph` on the bridge.
- [x] `fetchUrl` / `search`: ask instead of throw on an unlocked turn handling private memory; locked turns still refuse; approval remembered for the turn. Verified: tests (asked with the address named; declined throws; locked never asks; second fetch in the turn does not ask).
- [x] `runCommand`: per-command prompt with purpose and reach; "always" trusts the conversation; allowlist and web pairing unchanged. Verified: tests (prompt text names the command and purpose; always trusts; decline refuses; allowlist skips).
- [x] `skillgraph.ts`: availability, query (JSON), add repo, add website, curate (field validation, verdict enum), build; all through an injected runner. Verified: tests with a stub runner.
- [x] `skill_graph` tool offered only when available; dispatch with consent on add and curate. Verified: tests.
- [x] `query.py --json` in the graph repository so the tool parses structure, not columns.
- [x] Renderer: dialog removed, instant new chat, project picker, sorted and grouped list, project filter, rail button, settings field. Verified: `tsc`, prettier, smoke boot. Not asserted by a renderer test (none exist; tracked).
- [x] Main: three-button dialog for `run-command`; skill graph window.
- [x] Docs: execution-and-web, privacy-boundary, consent-and-spend, new skill-graph design doc, index rows, quality score, debt tracker.
- [ ] Exercise in the built app: one fetch on a turn with private memory in context; one command prompt with "always"; open the graph window; one `skill_graph query` turn. Done 2026-12-02 on a scratch profile, on the keyless pool model: the command prompt was raised by a real turn with the three buttons and the designed detail text, "always" stopped the prompt for the next command and "Don't" stopped the command (the native dialog was replaced by a recorder, so nobody has looked at it); the graph window opens (`npm run test:ui`); a model called `skill_graph` with a query and listed five entries. Not done: the fetch with private memory, which only a Claude turn can reach.
- [x] Commit. `77c2873` on 2026-12-01.

## Decision log

- 2026-12-01: **Ask, do not refuse, when private memory is in context and the model wants the web.** The address is visible to the user, which is more than the system prompt filter can offer. The lock stays a hard refusal.
- 2026-12-01: **Approval for the web holds for the turn, not the session.** The private material in play changes per turn; so does the question.
- 2026-12-01: **Per-command prompt replaces trust-once as the default path; "always" restores trust-once on demand.** The user asked for the prompt. The allowlist is kept because it is the user's own list.
- 2026-12-01: **The graph tools run through the executor.** Rule 4 (the executor is the only thing that runs commands) holds; the command strings are built by code from validated arguments, so the model never writes a shell line here.
- 2026-12-01: **Adding to the graph always asks.** Standing user instruction (2026-11-29). `query` does not ask: it reads local files and runs a local embedding.
- 2026-12-01: **Chats are no longer ended when a new one starts.** Ending compacted the old chat with a model call and closed it; Claude leaves chats open, and the quit path and automatic compaction already cover memory.

## Verification

2026-12-01, on the tree that became the commit:

- `npx tsc --noEmit`: clean.
- `npx prettier --check src tests`: clean.
- `npm test`: 290 tests, 290 pass (three new: the skill graph module with a stub runner, the `skill_graph` tool's offering and consent, project-by-path; two rewritten: per-command consent, the web under private memory; three reworded for the new refusal text).
- `npm run build` then `electron . --smoke-test` on a scratch profile: boots, bridge present, no Node in the renderer, the rail shows "New chat" and "Skill graph", the "Project (optional)" dialog is gone, the topbar shows the "No project" picker on the empty state.

Not run: the real graph tools from the app, the three-button dialog, a web-private prompt, a `skill_graph query` turn (listed in Steps and tracked as debt #24 and #25).

## Left open

- The renderer got its first interaction tests on 2026-12-02 (`npm run test:ui`).
- The skill graph's `add_repo.py` needs `gh` on the PATH and SkillSpector installed; the tool reports both plainly but cannot install them.
