# Context, caching and compaction: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/context-and-caching.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## Context and caching

- Since 2026-12-02 the store at least records it: `Store.write` sets `summary_stale` on a node whose body changed in a write that passed the summary back unchanged, and clears it on a write that brings a new summary.
- The append-only form is Anthropic's server-side context editing (`context_management.edits`, strategy `clear_tool_uses_20250919`, beta `context-management-2025-06-27`), which clears the same results without the client touching history; wiring it is the open item.

## Context work without a model

- When an *automatic* compaction gets no usable summary (provider down, over a ceiling, unreadable JSON) the record is written from the verbatim requests plus the digest and says no model wrote that part, so the window is still freed; that used to leave a full window full.
- Measured in [condense command output](2026-12-01-condense-command-output.md): 73% off a real `npm test` log, 95% off a 540-line container log, 0% and untouched on a 59-row table, all under 7 ms.

## What a turn loads without being asked

- Three things about it were wrong until 2026-12-01, found by running it over the real store: a chat in one project was being handed fifteen entries, ten of them from other projects or other chats.
- **Scope.** A node under `/projects/<name>` belongs to that project. It is loaded, pinned or retrieved, only in a chat of that project; `/projects/general`, `/rules`, `/knowledge` and everything else outside `/projects` are everyone's. A session summary is retrieved only into chats of the same project as the session it summarises. A note pinned in one project used to load into every chat in every other. Anything out of scope is still one `tree_search` away when the user asks about it: this is about what arrives unasked.

## Standing rules: listed everywhere, loaded where they apply

- Until 2026-12-02 every node under `/rules` was loaded whole into every conversation. The user found the cost on a question about trading strategies, answered with "concept-check questions" and a proof exercise: three rules written from study sessions, worded as if they were about everything, were in the prompt of a chat that had nothing to do with studying.
- Run over a read-only copy of the user's memory on 2026-12-02 (72 nodes, 5 rules): the trading question recalled no rule, a Racket homework chat recalled the teaching rule, a "teach me from the base up" chat recalled it too, and small talk recalled none.

## Compaction by rules, and the tool record

- From it the digest writes, ahead of anything drawn from prose: what was changed, what was tried and failed and whether a later try worked, the latest run of each command with its outcome, and what was read.

## Clearing, on a real turn

- 2026-12-02: the first Claude turns long enough to clear a stale result all failed with a 400 (`messages.N.cleared: Extra inputs are not permitted`). `clearStaleResults` marks the message it reduced, and the serialiser sent the mark. Clearing had only ever run under scripted transports, which do not serialise. The serialisers now drop it, and a test runs them over a cleared conversation.

