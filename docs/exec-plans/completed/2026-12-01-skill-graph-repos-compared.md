# The skill-graph repositories against Asgard (2026-12-01)

> Status: **completed**. A decision record, not a build: what each vetted repository does, what Asgard does for the same job, with the numbers each side has, and what is worth taking. Nothing here was implemented in this record.

Read from the local skill graph's registry entries (`data/repos.json`, each already triaged with SkillSpector on 2026-11-17 to 2026-12-01) and the READMEs it keeps under `data/raw/`. Asgard's own numbers come from the live evals in [2026-10-30-eval-v2-suite](2026-10-30-eval-v2-suite.md) and [2026-10-31-quick-by-default](2026-10-31-quick-by-default.md), the measured items in [the pool plan](../active/2026-12-01-pool-context-headless.md), and the design docs.

## Asgard's baseline, for reference

| Measure | Value | Source |
| --- | --- | --- |
| Quick tier, v2 suite, 3 passes | 36/36, 5,298 tok/task, $0.003, 1.7 s, 88% cache hits | eval 2026-10-30 |
| Deep + review, same suite | 36/36, 15,363 tok/task, $0.054, 14.8 s | eval 2026-10-30 |
| Self-triage overhead | ~500 tokens per quick turn, 0/35 escalations on easy suites | 2026-10-31 |
| Unasked context in a project chat | 15 entries / 1,888 tokens before scoping, 5 / 307 after | pool plan |
| Cached-prefix rewrites, 8 tool rounds | 2 with stepped clearing, 6 before | pool plan |
| Large tool result | over 3 x `toolOutputTokens` (6,000): one worker (Opus) digest call; below: trimmed to a preview plus a `tree_read` pointer, no model | `Engine.compress`, `Engine.trim` |
| Token estimate | bytes / 3, one rule for all content | `store.tokens` |
| Automatic compaction | rules only (verbatim requests + `digest()`), no model; model at end of session | context-and-caching |

Both suites are saturated, so pass rate cannot separate configurations; cost and latency can. There is no execution-heavy suite yet, which matters below.

## Each repository

### squeez (claudioemmanuel, Rust, pass-with-notes; installed on this Mac with buddy off)

**Approach.** Hook-level, model-free compression of tool output before it enters the context: a filter pack per command, exact and fuzzy (trigram Jaccard 0.85) dedup across the last 16 calls, log-template collapsing (`[xN] <template>`), relevance-ranked truncation that keeps error lines and the command's own terms, a dense summary for outputs over 500 lines with an identifier factsheet (SHAs, UUIDs, versions carried verbatim), a net-win gate (passes through when compression would save under 24 tokens), a preservation guard (stashes the original when under 70% of file paths and error markers survive), reversible stashes behind a retrieve tool, adaptive intensity by context pressure, re-injection of tracked state after compaction, and a content-class token estimate (dense output at about 1.9 chars per token, prose at 3.7).

**Numbers.** Their bench: 91% reduction on 46 fixtures at chars/4, confirmed at 83.5% under a real BPE tokenizer on 22 fixtures; p95 latency 7 ms, p50 under 0.3 ms. On this Mac: the hook reported about 35,500 tokens saved over 292 calls in one Claude Code session on 2026-12-01 (around 120 tokens a call, on a session that was mostly file edits rather than build logs), and the current session file shows 5,218 saved over 97 calls.

**Asgard today.** `trim` keeps a preview and a pointer (reversible, like the stash); `compress` sends anything over 6,000 tokens to an Opus digest, which is a paid call of several seconds per large result and reads the whole thing. No cross-call dedup, no template collapsing, no identifier factsheet, no net-win gate, one token rule for all content. `meta.actions` plus compaction by rules is the equivalent of its session memory.

**Take.** A rules pass in front of the digest, in `context.ts` beside `digest()`: dedup against the turn's earlier results, template collapse, relevance-ranked truncation with the factsheet, and the net-win gate; the worker digest only for what the rules cannot shrink under the limit. Expected effect is fewer digest calls (latency and money) and smaller previews on build and test output. Also the content-class token estimate: bytes/3 undercounts dense tool output and overcounts prose, which moves both the trim threshold and the cache arithmetic. Measure with an execution-heavy suite (tracker #24 territory), reporting digest calls per task, tok/task and s/task. This is the one item here with a measured mechanism behind it.

### provenance-core (prominence-chan, Python, pass-with-notes; reference only)

**Approach.** A local router that serves a dozen providers' free tiers as one API: every model scored into a tier (spark/ember/solstice/nova), requests stay in their tier, fail over inside it on a limit, a conversation sticks to one model, rule-based compaction for small windows, calibration that measures each model, subscription headroom read from local CLI state to decide when to divert.

**Asgard today.** Ported on 2026-12-01 as the `pool` provider (catalog, floors instead of bands, failover, cooldowns, sticky sessions, one key per provider) and as compaction by rules, stepped clearing and `mustMatch`. Its own measurement of narrative-versus-rules compaction (faithful but shorter, slower, empty one time in six) is what moved Asgard's default.

**Take.** Two things still not taken: calibration, so the catalog's scores are measured on this machine rather than copied priors (the catalog is unchecked since 2026-11-23); and ensembles, only ever for `highStakes`. Rejected and still rejected: the consumer-chat browser bridge, several keys per provider, pointing the shared Claude account at it.

### claude-code-router (musistudio, TypeScript, pass-with-notes; installed, unconfigured)

**Approach.** A gateway and control plane for coding agents: protocol translation across OpenAI, Anthropic and Gemini wire formats, routing by conditions on headers and bodies (its canonical rules: a background model for cheap tasks, a long-context model when the prompt passes a token count, a think model in plan mode), ordered fallbacks and retries, credential pools, request rewrites, add-on capabilities (vision, web search, MCP tools), per-client keys with quotas, and a request log with resolved route, latency, tokens and cost.

**Numbers.** None published.

**Asgard today.** `Engine.route` is two rules (ordinary to quick, deep research or high stakes to deep) plus the quick tier's own `escalate`. Failover lives in the pool. The call ledger and dashboard already record model, tokens and cost per call. Asgard is the client, so a gateway in front of it is not the shape; and its "local login import" of the Claude Code Keychain entry is exactly what rule 3 forbids on this Mac.

**Take.** Routing on request shape, which costs nothing to compute: a turn whose prompt passes a token count goes to the 1M-window tier; digests and compaction go to the pool when the turn is not handling private memory. One table of conditions in Settings, not a gateway. Measure cost per task before and after on the same suite; the one-loop experiment is the warning that routing changes rarely show in pass rate.

### oh-my-claudecode (Yeachan-Heo, TypeScript, pass-with-notes; not installed)

**Approach.** An orchestration layer over Claude Code: staged pipelines (plan, PRD, execute, verify, fix in a loop), `/team N:executor` fan-out including tmux panes running other vendors' CLIs, `/ralph` persistence loops that keep going until verified, `/deep-interview` Socratic requirement gathering with a clarity score before any code, and pattern extraction across sessions. Claims 30 to 50% token savings from model routing; no measurement published.

**Asgard today.** `delegate`, `explore` (best-first), `council`, `consult`, the auto-loop with a cross-vendor satisfaction reviewer (the ralph loop, bounded by five stops) and the high-stakes reviewer with read-only checks. No requirements interview. Asgard's own numbers say what staging costs on easy work: deep + review is 17x the quick tier's cost and 9x its latency for the same 36/36, and the advisor mesh was 12x for nothing.

**Take.** The deep interview, as one quick-tier call before an expensive turn when the request is vague: three to five questions, the answers folded into the brief. Gate it on `deepResearch` or `highStakes` so an ordinary turn never pays for it, and measure whether the interviewed turns finish in fewer rounds. Not taken: team fan-out across CLIs (other agents with the user's shell is rule 4, and the peers are paid in tokens); the pipeline as a fixed sequence (the saturated suites are the evidence that stages do not earn their cost on their own).

### Understand-Anything (Egonex-AI, TypeScript, pass-with-notes; not installed)

**Approach.** A multi-agent pipeline that turns a codebase or wiki into a knowledge graph (files, functions, classes, dependencies, each with a plain summary), a domain view, chat over the graph, diff impact, guided tours, incremental re-analysis keyed on changed files, a post-commit hook, and an MCP server that serves the built graph. Warns that the first run on a large repository is expensive; later runs are incremental.

**Asgard today.** The memory tree and content-word retrieval, project scoping, and the doc-gardening scan (code newer than its doc). No map of a codebase; a worker sent at a repository reads files cold each time.

**Take.** Later, and only if Asgard does sustained work on one repository: a per-project code map node (file, exports, one-line summary) built once and refreshed only for files changed since, so a delegate brief can name the files instead of the worker finding them. The incremental-by-changed-files pattern is the part worth copying; the dashboard is not. Measure tokens per coding task with and without the map before keeping it.

### last30days-skill (mvanhorn, Python, pass-with-notes; not installed)

**Approach.** A research skill that queries many sources in parallel (Reddit, HN, X, YouTube transcripts, Polymarket, GitHub, arXiv, patents, careers pages, web), ranks by engagement and money rather than search rank, degrades gracefully when a key is missing, and synthesises a cited brief; a setup wizard unlocks sources; a discovery mode finds what is trending.

**Asgard today.** Brave search plus fetch, the `researcher` role with its own search loop, hand-over past a context budget, mechanical citation checks. One search backend.

**Take.** Two keyless, terms-clean backends behind `web_search`: Hacker News (Algolia API) and Reddit's public JSON, ranked by score, so a research turn sees community signal without a key. And its degradation message: say which sources were unavailable and why, rather than silently searching less. Not taken: the cookie-based "search as you" (Keychain read of Chrome cookies, never on this Mac), the paid scrapers, the whole skill as a script (it needs network inside the sandbox, which the script tool does not have). Measure on a research suite that does not exist yet.

### promptfoo (OpenAI-owned, TypeScript, pass)

**Approach.** A declarative eval harness: a YAML matrix of cases x providers x assertions (deterministic, regex, JSON, model-graded rubrics), a side-by-side web viewer, caching, CI gates, and a red-team scanner with injection probe suites. A custom provider is a small JS file, so anything with an API can sit in the matrix.

**Asgard today.** `evals/` with two suites of its own graders (substring, regex, `answerPattern`), JSON reports, categories reported separately. Three injection tasks. Saturated; the next suite (one the quick tier fails) has been the open item since 2026-10-30.

**Take.** A promptfoo provider over the headless port, so Asgard's turns sit in a promptfoo matrix: the viewer, model-graded rubrics and CI gate come for free, and writing the harder suite becomes YAML rather than TypeScript. Its red-team probes against the headless port are a cheap way to grow the injection coverage from three tasks. Cost is one provider file and `PROMPTFOO_DISABLE_TELEMETRY=1`; it changes nothing in the engine. Do not point it at the shared Claude login; it takes keys from the environment.

### cinetic and blender-skills (media skills)

Both are agent skills with heavy toolchains (Remotion, ffmpeg, Chromium; Blender 5.3) and no bearing on the harness. If Asgard ever needs a product film or a 3D asset they are `/skills` imports whose commands run through the per-command consent prompt, and cinetic's own caveat applies: one film is one to two hours and several hundred thousand tokens.

## Side by side

| Job | Asgard | Best of the graph | Gap |
| --- | --- | --- | --- |
| Large tool output | trim to preview + pointer; Opus digest over 6k tokens (seconds, paid) | squeez: rules only, 83.5% BPE reduction, 7 ms p95, identifiers kept, reversible | rules pass missing |
| Token estimate | bytes/3 | squeez: by content class | dense output undercounted |
| Compaction | rules by default, verbatim requests, digest | provenance-core: same, measured | none |
| Free capacity | pool with floors, one key each | provenance-core: tiers, calibration, ensembles | calibration |
| Routing | 2 rules + self-triage (~500 tok/turn) | CCR: conditions on request shape, full route log | shape rules |
| Orchestration | delegate / explore / council / auto-loop; 17x cost for 0 gain on easy suites | OMC: staged pipeline, teams, deep interview; 30-50% claimed, unmeasured | interview only |
| Codebase memory | tree + retrieval | UA: incremental code graph | map node, later |
| Research sources | Brave + fetch | last30days: ~25 sources, engagement-ranked | 2 keyless backends |
| Evals | own runner, 2 saturated suites | promptfoo: matrix, rubric graders, viewer, red-team | provider file |

## Order to do it in, if any of it is done

1. Rules-first compression before the digest, and the content-class token estimate (squeez). Done the same day: [condense command output](2026-12-01-condense-command-output.md). The execution-heavy suite is still what measures it on live turns.
2. promptfoo provider over the headless port, which is also how that suite gets cheaper to write.
3. Request-shape routing rules (claude-code-router).
4. Deep interview behind deep research and high stakes (oh-my-claudecode).
5. HN and Reddit keyless search backends with a degradation note (last30days).
6. Pool calibration (provenance-core); project code map (Understand-Anything).

Not taken from any of them: gateways and Keychain imports, team fan-out through other CLIs, browser bridges and cookie sessions, several accounts per provider.
