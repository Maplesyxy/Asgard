---
description: The user's local repo and website graph as a tool: query, add, curate, the map window
covers: [src/main/skillgraph.ts, src/main/engine.ts, src/main/index.ts]
tests: yes, with a stub runner
live: `query` through the real executor and sandbox 2026-12-02 (outside the app, no model turn); `add_repo`, `curate` and the map window: never
reviewed: 2026-12-02
---
# The skill graph

Code: src/main/skillgraph.ts, src/main/engine.ts (`SKILL_GRAPH`, `skillGraphTool`), src/main/index.ts (`openSkillGraph`).

## Rules

- The graph's tools run through the executor in home scope, with every command line built by code. Test: "the skill graph runs its own tools through the runner in home scope, with arguments built here and never a model-written line".
- Querying is free; adding and curating ask; the auto-loop gets neither. Test: "skill_graph is offered only when the graph exists; querying is free, adding and curating ask, and the auto-loop gets neither".
- A query uses the network only until the embedding model is on disk. Test: "the first skill-graph query may fetch the embedding model, and later ones run offline".
- With no model on disk and no network, a query is refused before anything runs. Test: "a skill-graph query with no model on disk and no network is refused before anything runs".
- Nothing is added to the graph without the user saying so. (no test: it is the consent prompt)

## How it works

The user keeps a local registry of vetted GitHub repositories and design-reference websites at `~/Documents/claude_projects/repo-skill-graph` (or `settings.skillGraphDir`): each entry has a verdict, a note on when to reach for it, the reusable skills it offers, and a sector; the registry is embedded and drawn as a map in its own `index.html`. The user's standing instruction, to Claude Code and now to Astro, is to query it before building anything non-trivial and to offer, never assume, an add when a repository or site is pointed at.

Asgard does not reimplement any of that. `SkillGraph` runs the graph's own Python tools, `query.py`, `add_repo.py`, `add_website.py` and `build_graph.py`, through the executor in `home` scope with `cwd` set to the graph folder. Every command line is built in `skillgraph.ts` from arguments that have been through zod first (`owner/repo` by regex, verdicts by enum, website entries field by field), so the model names an action and its fields and never writes a shell line.

That keeps the rule that the executor is the only thing in Asgard that runs anything, and it keeps the sandbox, with its denied secret paths and read-only shell startup files, around a tool whose job is to clone strangers' repositories. The model's `purpose` field and the per-command prompt do not apply here because the model does not compose the command; the prompts below are the graph's own.

`query` runs without asking: it reads local files and runs a local embedding, offline (`network: false` on the spec regardless of `commandNetwork`). `query.py` grew a `--json` flag for this so the tool parses structure rather than columns, and the parser takes the last line that is a JSON list because the embedding library prints progress to stdout first. `add_repo` asks (`skill-graph-add`): the prompt says it will fetch metadata and the README with `gh`, shallow-clone into a temporary directory, scan with SkillSpector and file the entry with verdict `hold`, and that nothing from the repository is run.

It needs the network and refuses with a pointer to Settings when `commandNetwork` is off. `add_website` asks with the entry's name and summary shown; it fetches nothing, since a website reference records what the user and Astro observed. `curate` writes exactly the curated fields of one existing entry in `data/repos.json` and rebuilds; it asks (`skill-graph-curate`) only when the verdict it would set is `pass` or `pass-with-notes`, because that is what makes an entry recommendable, and the prompt shows every field it would write. A curation to `hold` or `fail` is written without a question: it recommends nothing.

The auto-loop may query and may not add or curate, for the reason it may not run commands on the user's files: a prompt with nobody at the keyboard is not consent.

The embedding model is the one thing `query` may need the network for, once. The graph's tools load it with fastembed, whose default cache is a folder under the temporary directory, and the executor gives every command a temporary directory of its own. So under the sandbox the cache was always empty, the library tried to download the model, and with the network off every query failed with a traceback.

`SkillGraph.run` now sets `FASTEMBED_CACHE_PATH` to `modelCache()`, a folder inside the graph, on every command; `query` runs with the network only while `modelCached()` is false, and when the model is missing and commands may not use the network it refuses before anything runs and says what to do.

The tool is offered whenever the folder and its `.venv` exist, which is stable per machine, so the tool list and with it the cached prefix do not change turn to turn. The system prompt tells the model to query before non-trivial builds, name the entry that informed the approach, offer an add when the user points at a repository or site, curate after reading the triage, and never recommend or install a `hold` or `fail` entry. The last rule is also enforced upstream: `query.py` only returns entries whose verdict is in the graph's own `SHOWN` set.

The map opens from the rail in its own `BrowserWindow`: no preload, no Node, sandboxed, loading `file://<dir>/index.html`, whose scripts are the graph's own `static/` files. It is a document, not part of the app. Links in it (every one is a repository or a reference site) open in the user's default browser rather than navigating the window, which is what the page's author intended; the window never navigates anywhere.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-skill-graph-history.md), moved out of this doc on 2026-12-02.
