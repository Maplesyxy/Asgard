# Free pool, context work without a model, headless (2026-12-01)

> Status: **active**. Committed, merged to `master` and installed (2026-12-01). Two verification steps are left and both need something only the user has: a key for a pooled provider, and a Claude turn in the installed app (the stored key could not be used from a scratch profile on 2026-12-02: a development build cannot decrypt it).

## Goal

Bring across what was worth taking from three projects read on 2026-12-01 (prominence-chan, provenance, provenance-core): a pool of free-tier providers behind one provider name, and the pieces of harness discipline Asgard was missing. Each was chosen because it closed something already known to be open here, not because it existed there.

## Approach

New behaviour goes in new, pure modules where it can (`pool.ts`, `context.ts`, `headless.ts`) and reaches the engine through small edits, so the 216 existing tests keep meaning what they meant. Nothing that needed a provider's terms broken was taken: no web-chat bridge, no several-accounts-per-provider.

## Steps

- [x] Free pool as a fifth provider: catalog, floors per tier, ranking, failover, cooldowns, sticky sessions, one key per provider. Verified: 14 tests against stand-in endpoints through an injected `fetch`.
- [x] Stale tool results cleared in steps of four, so the cached prefix survives between moves. Verified: a test that replays twelve rounds and counts prefix changes (2, against 6 for the old behaviour over eight rounds).
- [x] Compaction of a large slice from a code-built digest; automatic compaction still frees the window when no summary can be written. Verified: tests on a ten-turn session.
- [x] Reviewer proposes read-only commands and the harness runs them; only a failing check buys a revision. Verified: tests with a fake executor, including a refused destructive command.
- [x] `mustMatch` literals from the user's request in every delegate brief. Verified: test.
- [x] Improvement trial and rollback. Verified: tests on a real temporary git repository (crash, clean quit, failed build, a rollback that no longer applies).
- [x] Headless loopback port. Verified: 4 tests, and a live probe of the built app on a scratch data folder (health 200, no token 401, with an Origin 403, exit when the parent pipe closed).
- [x] Researcher hand-over past a context budget. Verified: test.
- [x] Strain score stored per reply and a note in the interface. Verified: tests for the score; the note has not been seen rendered.
- [x] A build that cannot read a newer build's settings says so and stops. Verified: test, and current code read a copy of the real settings (50 keys) without error.
- [x] Installer `Asgard-2026.12.1-arm64.dmg` built. Verified: `npm run dist` exit 0; smoke boot of the build passes.
- [x] Knowledge base restructured: `AGENTS.md` as a map, `docs/` as the system of record (design docs with an index, core beliefs, quality score, plans, debt tracker), old root `PLAN.md` split verbatim into execution plans. Verified: tests that fail on a dead link, an unindexed design doc, or a map over 130 lines.
- [x] Doc gardening: a recurring scan with no model, and a docs-only improver run when it finds drift. Verified: tests on a temporary repository, and the scan run on this one (clean).
- [x] Unasked context scoped and tightened: project nodes only in their own project's chats, retrieval on content words, folders never loaded. Verified: tests, and `Engine.context` run over a copy of the real store before and after (a project chat went from 15 entries and 1,888 tokens to 5 and 307).
- [x] A per-turn tool record (`meta.actions`) and automatic compaction by rules with no model call. Verified: tests, including that the same slice gives the same bytes.
- [x] "Improve now" reports why a run cannot start, and an installed app finds the checkout it was built from. Verified: test for the reason; the cause was read from the real settings (`repoPath` blank in a packaged app).
- [x] Side panel beside each conversation for what a reply made (long or previewable code blocks, notes saved to memory), tabs kept per conversation; copy through main; a reopened conversation lands on its latest message.
- [x] The improver's apply step fixed after it overwrote uncommitted files on its first real run. Verified: two regression tests on a dirty repository; both lost files compared byte for byte against the run's snapshot after recovery.
- [x] Self-update loop after prominence-chan, inside the app: deep-tier supervisor before auto-apply, `CHANGELOG.md` in the source, restart only when nothing is queued. Verified: tests for the veto, an unreachable supervisor and the changelog. The self-swap of an installed app has not been exercised.
- [x] Open the new installer and confirm the app reads the existing data. Verified 2026-12-02 from a read-only copy of the installed app's database: the build installed at 19:22 on 2026-12-01 went on to work three gaps from its own ledger and apply them (rows updated 23:26, 23:38 and 00:27 UTC), and wrote call rows after the install. Nobody recorded looking at its screens.
- [x] Pool exercised live through the keyless gateway: card rendered in the built app on a scratch profile, gateway switched on, "Test the pool" answered (call log: `pool:kilo/nvidia/nemotron-3-ultra-550b-a55b:free`, about one second).
- [ ] Add one keyed provider's key, run "Test the pool", send one real turn on it. Correct `POOL_CATALOG` from what actually answers.
- [x] Look at the strain note in the running app. Verified 2026-12-02: `npm run test:ui` seeds a pressed conversation in the built app on a scratch profile and asserts the note and both reasons render; the screenshot was read.
- [ ] One live high-stakes turn that runs a command, to see a reviewer check run for real. Tried 2026-12-02 on a scratch profile with the stored key copied as ciphertext: the request failed at once, because a development build cannot decrypt a key the installed app sealed. It has to be done in the installed app.
- [x] Commit. `54e6596` on 2026-12-01, merged to `master` and pushed.

## Decision log

- 2026-12-01: **The pool is an ordinary untrusted provider.** Adding it to `Provider` and leaving it out of `PRIVATE_SAFE` and `AUTO_ROUTED` gave it the whole privacy boundary with no pool-specific privacy code. A separate transport outside the provider union would have needed every check written again.
- 2026-12-01: **One key per provider, fixed slots.** The source project supports several keys per provider and notes which providers forbid it. Asgard does not build it at all. The catalog is code, not a setting, so the key slots can be fixed and typed.
- 2026-12-01: **A floor, not a band.** The source project serves a tier strictly from its score band. Here a tier names the lowest score allowed, so a stronger free model is used when it has capacity. "Never below" is the guarantee that matters; "never above" guards nothing.
- 2026-12-01: **No failover after text has streamed.** A second model's answer printed after half of the first is worse than an error.
- 2026-12-01: **Reviewer checks only on turns that ran commands, and only read-only ones.** First version offered them on every high-stakes turn, which changed the reviewer's prompt for turns with nothing to check and broke an existing test that pinned that payload. The test was right.
- 2026-12-01: **Automatic compaction falls back to the digest; ending a session does not.** First version fell back in both. An existing test expects a failed end-of-session compaction to stay retryable, and it is right: ending a session is the user asking for the proper record.
- 2026-12-01: **Not taken:** the no-tool-call orchestrator (its own benchmark had it finishing 4 of 10 against 8 of 10 at 2.7 times the calls), the fork-hook manifest (Asgard is not a fork), the web-chat bridge and saved sign-ins (provider terms).
- 2026-12-01: **An older build refuses a newer build's settings rather than dropping what it does not know.** Dropping an unknown key and saving would hand the newer build a config with the key missing, which it fills from a default, and for the execution scope the default is the permissive one.

- 2026-12-01: **Keyless gateway on by default.** Shipped off; the user hit "no usable provider" on first use and asked for it to work the way the source project does, which is with this gateway answering before any key exists. The switch and its warning stay in the card.

- 2026-12-01: **Short questions need one content word, long ones two.** Requiring two everywhere dropped a correct node for "when does the freeze end", which an existing test caught: a short question is mostly its topic word.
- 2026-12-01: **Other projects are excluded from unasked context, not from search.** A cross-project question is still answered, through `tree_search`; what changed is what every turn pays for without asking.
- 2026-12-01: **Compaction by rules is the default, the model is the option.** The reverse of the first version shipped the same day, on the user's report that Asgard did not follow provenance's compaction. End of session keeps the model, since decisions and preferences are extracted there.

- 2026-12-01: **The first real improvement run reset two uncommitted files.** Recovered from the run's baseline commit in its worktree. Lesson recorded in the design doc: never `--3way` on a tree with uncommitted work. Until this branch is committed, the worktree snapshots are the only copy of a day's work, which is itself the bigger risk.
- 2026-12-01: **Previews run without scripts.** A page or drawing in the side panel is shown in a frame with an empty sandbox. Model output is untrusted here everywhere else, and the panel is not the place that changes.

## Verification

Run: `npx tsc --noEmit` clean, `npx prettier --check src tests` clean, `npm test` 284 of 284, `npm run build`, `npm run dist`, smoke boot, headless probe.

Not run on 2026-12-01: any pooled provider; any real model call through the new paths; the Settings pool card and the strain note on screen; the installed app against the real data folder.

Run on 2026-12-02, in the built app on scratch profiles, on the keyless pool model (`pool:kilo/nvidia/nemotron-3.5-super-vl:free`, no cost): two turns through the headless port (a reply in 2 s; a command turn refused because nothing headless can approve); four turns in the window (commands, a declined command, a `skill_graph` query); a turn holding one private and one ordinary pinned note, where the model gave the ordinary one and said the other was withheld; and a `script` tool turn that returned the right number on its fourth attempt at the arguments. Still not run: any keyed pooled provider, and a reviewer check on a real turn.

## Left open

Tracked as #15 to #21 in the [tech-debt tracker](../tech-debt-tracker.md).
