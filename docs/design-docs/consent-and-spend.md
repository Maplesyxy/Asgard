---
description: The one consent seam, the `always` answer, per-call spend holds, daily ceiling
covers: [src/main/engine.ts, src/main/index.ts]
tests: yes
live: not recorded
reviewed: 2026-12-08
---
# Consent and spend

Code: src/main/engine.ts (`approve`, `withinBudget`), src/main/index.ts (`askUser`).

## Rules

- Anything that spends money, runs code or reaches outside the machine goes through `Engine.approve` as a `ConsentRequest` carrying `title`, `detail` and `ifDeclined`. Test: "every command on the user's files asks, with the command and its purpose shown; 'always' stops the asking for that conversation; the allowlist never asks".
- The dialog's default is refusal, and with no window the answer is no. Test: "a headless turn cannot approve anything: a command on the user's files is refused".
- Only `run-command` may be answered `"always"`, and the engine decides what that covers. Test: "the allowlist never covers a command that follows a web page".
- Spend is checked before each provider call, with a hold reserved across the call. Test: "a turn stops and asks once it passes the spend ceiling".
- Approving clears one tranche, never the ceiling. Test: "approving clears one more tranche, not the ceiling".
- The daily ceiling is summed from the call log, so it survives restarts. Test: "the daily ceiling is checked before the turn starts, from the call log".
- Zero on a ceiling is a choice to stop asking. Test: "no ceiling means no prompt".
- An unpriced provider is reported as unmetered, never shown as free. (no test)
- A notification to the user's phone is a standing choice made in Settings, not a question each time: see [notifications](notifications.md) for what may be in one. Test: "out of the box a notification is shown on this machine and nothing leaves it".

## How it works

### Consent

`index.ts` holds one `askUser` handler and passes it to both, so there is exactly one of these dialogs in the app. Every request carries the same three fields because they are the three questions the user would otherwise have to ask: `title` (what for), `detail` (how it will go about it), and `ifDeclined` (what refusing costs). Main renders them in a modal whose default button is always refusal. The answer is a `Consent`: yes, no, or, for `run-command` only, `"always"`, which runs this one and stops asking for the rest of the conversation.

No other kind offers it, because "always" would mean something different for each of them (every fetch this turn? every repository ever?), and the engine, not the dialog, decides what the word covers. With no window (headless, or the improver's own prompts, which are yes or no) the answer is no. Do not add a sensitive action that bypasses this seam, and do not add a consent request that omits `ifDeclined`.

The kinds, and what each one is for: `run-command` (a command on the user's files, with its purpose), `run-after-web` (a command on a turn that has read a page; asks even when commands are otherwise trusted, with its own "don't ask again" for the conversation, `Engine.webRunTrusted`), `trust-folder` (retired as a question, kept as a kind), `web-private` (an address or query leaving the machine while private memory is in context), `skill-graph-add` and `skill-graph-curate` (changing the user's local skill graph), `show-page` (a page served from this machine opened in its own window; has its own "don't ask again" for the conversation, `Engine.pageTrusted`), `improve-run` and `push-docs` (the improver), `spend-turn` and `spend-day` (money).

Spend is checked **before** each provider call, not after the turn: a deep turn fans out to a dozen calls, and an after-the-fact total is a bill rather than a decision. Checking is not enough on its own, because `turnSpend` only moves when a call _returns_ — eight delegates in one `Promise.all` all passed the same stale total. A call reserves a pessimistic hold before dispatch and releases it when the real cost is known, and the trigger is committed plus held. A hold is pessimistic; a trigger is not.

An unpriced provider cannot be metered at all: the three non-Anthropic tables ship as zeros, those calls are billed by the vendor and counted as $0 here, and `Engine.unmeteredProviders()` is what reports it. `spendPerTurn` clears one tranche at a time, so approving does not remove the ceiling -- a long turn is asked again at each further multiple. `spendPerDay` is summed from the call log before a turn starts, so it survives restarts and counts every tier. Zero on either is an explicit choice to stop asking. Estimates are only as good as the price tables in Settings, and the prompt says so.

### A schedule's standing answer

`schedule-add` is the one prompt whose yes covers something that happens later: a turn that starts by itself, and a check command that runs before it without asking each time. The prompt shows the task and the command in full, the answer is tied to the folder, scope and network setting it was given under, and the turn it starts is an ordinary one that asks for everything else as usual. Past the daily ceiling a scheduled turn waits instead of asking. See [scheduled-work](scheduled-work.md).

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-consent-and-spend-history.md), moved out of this doc on 2026-12-02.
