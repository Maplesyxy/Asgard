# Skills and programmatic tool calling

Verification status and last review: see [index.md](index.md). Code: src/main/skills.ts, src/main/script.ts.

## Skills

`/skills` holds procedures as nodes of kind `skill` (`src/main/skills.ts`). The system prompt carries one line per skill (path, name, description) in the stable block, before the rules; the body is read on demand with `tree_read`. Files in `<userData>/skills/` (`name.md` or `name/SKILL.md`, YAML front matter with `name` and `description`) are imported at launch and by "Reload skills" in Settings; unchanged files are not rewritten. Writes under `/skills` take approval like rules (`rulesAffected`).

## Programmatic tool calling

`script` (`src/main/script.ts`) lets the model write JavaScript that calls its tools as functions, so intermediate results never enter the context window: only console output and the returned value come back, and those go through the same `compress`/`trim` path as any tool result. The script runs in a child Node process under the executor's `sandbox-exec` profile (no network, no files outside its workspace, scrubbed environment), so it needs a Node binary outside the home directory (`/opt/homebrew/bin/node`); the child asks for tool calls over fd 3 and the engine answers them through `Engine.tool`, `search` and `fetchUrl`, with the provider, privacy and web-access checks of a direct call. The tools exposed to a script are exactly the tree tools plus, when the turn has them, `web_search` and `fetch_url`; nothing else, and no delegation. A fetch inside a script marks the turn `webRead` like a direct fetch. Limits in `SCRIPT_LIMITS`: one script is 90 seconds, 100 tool calls, 256 KB of output. The tool is offered only when sandboxed execution is enabled in Settings, because it is model-written code running on the machine, however contained.
