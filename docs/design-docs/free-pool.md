---
description: Pooled free-tier providers, floors, failover, one key each
covers: [src/main/pool.ts, src/main/providers.ts]
tests: yes, against stand-in endpoints
live: keyless gateway: real turns with tool calls, 2026-12-01 and 2026-12-02. Keyed providers: never, ids unconfirmed
reviewed: 2026-12-02
---
# The free pool

Code: src/main/pool.ts, src/main/providers.ts (`pooled`).

## Rules

- A pooled request is never answered below its floor. Test: "a pooled request is never answered below its floor".
- One key per provider. No second slot, and no driving a consumer chat site as an API. (no test: `POOL_SLOTS` is fixed)
- The pool is an ordinary untrusted provider: not in `PRIVATE_SAFE`, not in `AUTO_ROUTED`. Test: "the pool is an ordinary untrusted provider to the engine".
- A rate limit rests the whole provider, a refused key is set aside, a server error rests one model. Tests: "a rate limit rests the whole provider for the time it asked for", "a refused key is set aside until the key is replaced", "a server error rests only that model, backing off as it repeats".
- A conversation stays on the model it started with while it is healthy. Test: "a conversation stays on the model it started with while it is healthy".
- An empty reply is a failure. Test: "an empty reply from a pooled model counts as a failure".
- No failover once text has streamed. (no test)

## How it works

`pool` is a fifth provider: several providers' free tiers behind one name (`POOL_CATALOG` in `pool.ts`: Google AI Studio on the existing Gemini key, Groq, OpenRouter, NVIDIA, SambaNova, Cohere, Z.ai, Requesty, and the keyless Kilo gateway behind `poolAnonymous`). It is not in `PRIVATE_SAFE` and not in `AUTO_ROUTED`, so everything that already holds for ChatGPT holds for it without a line of pool-specific privacy code: private entries are stripped, sealed replies are `WITHHELD`, and it serves a turn only when the user picks it in the composer or a role names it.

A request asks for a strength, not a model: `poolFloor` in Settings gives the lowest catalog score allowed per tier. Candidates are ranked by score, then by headroom against the published limits, with the conversation's current model first while it is healthy (`ModelRequest.session`, which `Engine.call` fills in) so a provider's prefix cache stays warm. **It is never served below its floor.** When nothing at that strength has capacity the call throws `PoolExhausted` naming the cause that would change the outcome (no keys, nothing strong enough among the keys held, everything resting); a weaker model quietly answering in place of the one asked for is a wrong answer nobody can see.

A role's `model` may pin one pooled model as `provider/model`, which bypasses the floor because naming a model is choosing it.

Failures decide who rests: 429 and 402 are the account's, so the whole provider rests (for `Retry-After`, else a minute; an hour for 402); 401 and 403 set the key aside until it is replaced; 404 rests the model for an hour (it left the line-up); anything else, an empty 200 included, backs the model off from thirty seconds to an hour. Each attempt is one request with no SDK retries, because here the retry is the next model. Once text has been streamed to the interface the turn is committed to that model: failing over would print a second answer after half of the first.

**One key per provider.** `POOL_SLOTS` are fixed credential slots, one each. Stacking several accounts at one provider to multiply its free allowance is what several of those providers' terms forbid, and it is deliberately not built: the pool spreads work across providers. Do not add a second slot for a provider. The same goes for driving a provider's consumer chat site as an API.

Free line-ups change weekly; a model id that has gone answers 404 and rests, so a stale entry costs one request an hour, not a broken pool. Update `POOL_CATALOG` rather than adding settings for it. Pooled calls are counted at $0; a Google key on a billed project is charged by Google regardless, and the Settings card says so.

No keyed provider has been called.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-free-pool-history.md), moved out of this doc on 2026-12-02.
