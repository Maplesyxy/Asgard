# Asgard architecture

The top-level map: what the processes are, which module may depend on which, and where each domain lives. The reasoning behind each domain is in [docs/design-docs/](docs/design-docs/index.md); this file is only the shape.

## Processes and the one rule between them

Electron main owns SQLite, credentials, provider clients, routing, context construction, verification and tools. The React renderer has no Node or network capabilities. The sandboxed preload exposes only the typed `API` in `src/shared/types.ts`; validate every IPC argument again in main.

```
renderer (React, no Node, no network)
   │  window.asgard: the typed API in src/shared/types.ts
preload (contextBridge, 45 lines)
   │  ipcMain "asgard:*", every argument re-validated with zod
main/index.ts ── window, IPC handlers, consent dialog, headless port
   │
main/engine.ts ── a turn: routing, context, tool loop, checks, compaction
   │
   ├─ providers.ts ─ pool.ts        model calls (Anthropic, OpenAI-compatible, the free pool)
   ├─ store.ts                      SQLite: memory tree, FTS5, sessions, proposals, gaps, calls
   ├─ settings.ts                   settings + safeStorage credential envelope
   ├─ executor.ts ─ script.ts       sandboxed commands; model-written scripts
   ├─ web.ts ─ search.ts, browserbase.ts   page fetch, search, rendered fetch
   ├─ attachments.ts, skills.ts     user-dropped files; skill nodes
   ├─ checkpoint.ts                 snapshots of the working folder in a shadow git directory
   ├─ notify.ts                     notifications: this machine, and an ntfy topic
   ├─ schedule.ts                   when a schedule is due, and what its check says (pure functions)
   └─ context.ts, attempts.ts       context and scored work with no model (pure functions)
main/improve.ts ── self-improvement, beside the engine, never an agent tool
main/headless.ts ── loopback HTTP over the same engine
```

## Layering

Dependencies point one way. These are the imports as they stand (2026-12-01); a new one that points the other way is a design change, not a convenience.

| Module | May import | Is imported by |
| --- | --- | --- |
| `src/shared/types.ts` | `zod` only | everything, both processes |
| `store.ts`, `executor.ts`, `web.ts`, `pool.ts`, `context.ts`, `checkpoint.ts`, `notify.ts`, `schedule.ts` | nothing in `src/main` | the layers above |
| `attempts.ts` | `condense` | engine |
| `settings.ts`, `skills.ts` | `store` | engine, index, providers, improve |
| `search.ts`, `browserbase.ts` | `web` | engine |
| `providers.ts` | `settings`, `pool` | engine, index, script, attachments (types) |
| `script.ts` | `executor`, `providers` (types) | engine |
| `attachments.ts` | `providers` (types) | engine |
| `engine.ts` | all of the above | index, headless |
| `improve.ts` | `settings`, `store` | index |
| `headless.ts` | `engine`, `store` (types) | index |
| `ipc.ts` | `providers` (its error type) | index |
| `index.ts` | engine, headless, improve, ipc, providers, settings, skills, store | nothing: it is the entry point |
| `src/preload` | `shared/types` (types) | nothing |
| `src/renderer` | `shared/types` | nothing |

Three rules follow from the table and are worth stating because they are easy to break without noticing:

- The renderer imports nothing from `src/main`. Anything both sides need (a schema, a threshold like `strained`) lives in `src/shared/types.ts`.
- `pool.ts`, `context.ts` and `attempts.ts` are pure: no network, no store, no settings. They are given what they need and are tested without fixtures.
- `improve.ts` does not import the engine and the engine cannot call it. It is triggered by gaps through `engine.onGap`, wired in `index.ts`.

## Domains

Each row is a product domain: where its code is, and the design doc that explains it.

| Domain | Code | Design doc |
| --- | --- | --- |
| Privacy boundary | `engine.ts`, `shared/types.ts` | [privacy-boundary](docs/design-docs/privacy-boundary.md) |
| Consent and spend | `engine.ts`, `index.ts` | [consent-and-spend](docs/design-docs/consent-and-spend.md) |
| Execution and the web | `executor.ts`, `web.ts`, `search.ts`, `browserbase.ts` | [execution-and-web](docs/design-docs/execution-and-web.md) |
| Tiers and routing | `engine.ts`, `providers.ts` | [tiers-and-routing](docs/design-docs/tiers-and-routing.md) |
| The free pool | `pool.ts`, `providers.ts` | [free-pool](docs/design-docs/free-pool.md) |
| Reasoning loop and checks | `engine.ts`, `context.ts` | [reasoning-loop](docs/design-docs/reasoning-loop.md) |
| Notifications | `notify.ts`, `engine.ts`, `index.ts` | [notifications](docs/design-docs/notifications.md) |
| Scheduled work | `schedule.ts`, `engine.ts`, `store.ts`, `index.ts` | [scheduled-work](docs/design-docs/scheduled-work.md) |
| Scored work (objectives, attempts, checkpoints) | `attempts.ts`, `checkpoint.ts`, `engine.ts`, `store.ts` | [scored-work](docs/design-docs/scored-work.md) |
| Subagents and research | `engine.ts` | [subagents-and-research](docs/design-docs/subagents-and-research.md) |
| Context, caching, compaction | `engine.ts`, `context.ts` | [context-and-caching](docs/design-docs/context-and-caching.md) |
| Skills and scripts | `skills.ts`, `script.ts` | [skills-and-scripts](docs/design-docs/skills-and-scripts.md) |
| Self-improvement | `improve.ts` | [self-improvement](docs/design-docs/self-improvement.md) |
| Headless | `headless.ts`, `index.ts` | [headless](docs/design-docs/headless.md) |
| Measuring | `evals/` | [measuring](docs/design-docs/measuring.md) |

How each domain is doing is graded in [docs/QUALITY_SCORE.md](docs/QUALITY_SCORE.md).

## Files

- `src/main/store.ts`: SQLite tree, FTS5, sessions, proposals, call aggregates.
- `src/main/settings.ts`: safeStorage credential envelope and settings.
- `src/main/providers.ts`: the Anthropic transport (Claude, the built-in provider) and the OpenAI-compatible transport shared by ChatGPT, Gemini and DeepSeek. Both stream when the caller passes `onDelta` and both honour `signal`. Transient thinking blocks remain in memory only and surface as `ModelReply.reasoning`. `WireMessage.media` is expanded by each transport into its own image/document block shape.
- `src/main/engine.ts`: Astro orchestration, context, tool policy, compaction and verification.
- `src/main/pool.ts`: the free pool. Catalog of free-tier providers, usage windows, cooldowns, sticky sessions and the choice of candidate; no network code (the call is the OpenAI-compatible transport in `providers.ts`).
- `src/main/context.ts`: context work that needs no model. `mustMatch` (literals of the user's request), `digest` (the extractive brief), `readOnlyCheck` (which reviewer-proposed commands may run) and `strain` (how hard a turn pressed on its window).
- `src/main/attempts.ts`: scored work that needs no model. `parseScore` (a score off a command's output), `failureSignature`, `renderLedger` (what a prompt is shown of the attempts) and `doneGate` (a claim of success held to what ran).
- `src/main/checkpoint.ts`: snapshots and restores of the working folder as git trees in a shadow directory under the data folder. Fixed arguments, never a model's text.
- `src/main/notify.ts`: what is sent as a notification and where. The desktop and the network call are handed in, so it is tested without either.
- `src/main/schedule.ts`: scheduled work that needs no model. `parseCron` and `nextCron` (a five-field line in local time), `nextDue`, and `checkVerdict` (whether the command that ran before the model leaves anything to do).
- `src/main/headless.ts`: the loopback HTTP port for running the engine with no window.
- `src/main/attachments.ts`: the only filesystem reader. Reads paths the user dropped or chose in the OS picker, walks folders, expands zips with a synchronous reader under hard size caps, reduces Word, PowerPoint and Excel documents (.docx, .pptx, .xlsx) to text, identifies a file with no usable extension by its leading bytes, and keeps extracted text and image/PDF bytes in main. Archives stay text-only: an Office document inside one is read, an image or PDF is not.
- `src/main/skills.ts`: skill front matter, import from the skills folder, the prompt index.
- `src/main/script.ts`: the script tool: sandboxed child runtime, fd-3 bridge, limits.
- `src/main/improve.ts`: the gap ledger's consumer. Worktree snapshot, coding agent, independent checks, proposal, apply and rebuild.
- `src/main/index.ts`: secure window lifecycle and IPC endpoints.
- `src/main/ipc.ts`: the check every IPC call passes before its handler runs (`trustedSender`, `guarded`), apart from the entry point so it is tested without Electron.
- `src/preload/`: minimal bridge. `src/shared/`: schemas and types.
- `src/renderer/`: the React interface — a chat rail, one centred conversation column and a docked composer. The memory tree is Asgard's internal reference surface and lives behind the Memory panel, not in the chat chrome; the context inspector is a drawer the user opens.
- `tests/`: real in-memory SQLite and deterministic fake transports; never live paid calls.
- `evals/`: the measurement harness. `tasks.ts` holds the first task set and `tasks-v2.ts` the harder second one (`--suite=v2`), each task with a grading contract written before it runs; `run.ts` runs every task through each harness configuration and reports pass rate overall and per category, cost per task, tokens per task, seconds per task and cache rate, with `--repeat=N` for a spread across runs. `npm run eval` runs it against a scripted transport (free, proves the plumbing, scores meaningless); `npm run eval -- --live` runs it for real and needs `ANTHROPIC_API_KEY`, which `scripts/eval.mjs` will also take from the login keychain item `asgard-eval-anthropic`, and `electron scripts/eval-live.cjs --live` takes from the key the app itself stores (decrypted in app context, handed to the child environment only).
- `scripts/`: build/dev/test runners. `scripts/icon.mjs` rasterises `assets/icon.svg` into the iconset and `.icns` using Electron, so regenerating the app icon needs no image toolchain: edit the SVG and run `npm run icon`. `outputs/installer/`: generated macOS installer.
- `ARCHITECTURE.md`, `AGENTS.md`, `docs/`: the knowledge base. `docs/` is the system of record; see [AGENTS.md](AGENTS.md) for the map. Each source folder has its own short `AGENTS.md` of rules. `scripts/docs.mjs` (`npm run docs`) writes the design-doc index from each doc's front matter, and the debt tracker and quality score from `docs/exec-plans/tech-debt.json` and `docs/quality.json`.
