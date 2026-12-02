---
description: Skill nodes, the sandboxed script tool
covers: [src/main/skills.ts, src/main/script.ts]
tests: yes: skills have their own file (front matter, import, links, the index); script tool as before
live: the script tool ran on a real turn 2026-12-02 (free pool model); skills: not recorded
reviewed: 2026-12-02
---
# Skills and programmatic tool calling

Code: src/main/skills.ts, src/main/script.ts.

## Rules

- The prompt carries one line per skill and never a body. Test: "index: one line per skill, in the order given, with the description and never the body".
- Import never follows a symbolic link. Test: "import: a symbolic link is never followed, as a file, as a folder or as SKILL.md".
- An unchanged file is not rewritten, and a removed file leaves its node. Test: "import: new, changed, unchanged and removed files".
- A skill the user locked stays private when its file changes. Test: "import: a skill the user locked stays private when its file changes".
- Writes under `/skills` take approval, like rules. (no test of its own: the rule path is tested)
- A script runs in the executor's sandbox and may call the tree tools and, when the turn has them, the web tools; nothing else, and no delegation. (no test named for it)
- The script tool is offered only when sandboxed execution is on. (no test named for it)

## How it works

### Skills

`/skills` holds procedures as nodes of kind `skill` (`src/main/skills.ts`). The system prompt carries one line per skill (path, name, description) in the stable block, before the rules; the body is read on demand with `tree_read`. Files in `<userData>/skills/` (`name.md` or `name/SKILL.md`, YAML front matter with `name` and `description`) are imported at launch and by "Reload skills" in Settings; unchanged files are not rewritten, and a file that is removed leaves its node in place, since a file going away is not the user deleting a skill. A front-matter fence that is never closed is body text, and is not taken for the description.

At most 200 files are read, 200,000 characters each. Writes under `/skills` take approval like rules (`rulesAffected`).

### Programmatic tool calling

`script` (`src/main/script.ts`) lets the model write JavaScript that calls its tools as functions, so intermediate results never enter the context window: only console output and the returned value come back, and those go through the same `compress`/`trim` path as any tool result. The script runs in a child Node process under the executor's `sandbox-exec` profile (no network, no files outside its workspace, scrubbed environment), so it needs a Node binary outside the home directory (`/opt/homebrew/bin/node`); the child asks for tool calls over fd 3 and the engine answers them through `Engine.tool`, `search` and `fetchUrl`, with the provider, privacy and web-access checks of a direct call.

The tools exposed to a script are exactly the tree tools plus, when the turn has them, `web_search` and `fetch_url`; nothing else, and no delegation. A fetch inside a script marks the turn `webRead` like a direct fetch. Limits in `SCRIPT_LIMITS`: one script is 90 seconds, 100 tool calls, 256 KB of output. The tool is offered only when sandboxed execution is enabled in Settings, because it is model-written code running on the machine, however contained.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-skills-and-scripts-history.md), moved out of this doc on 2026-12-02.
