---
description: Private memory, sealed replies, who may receive what
covers: [src/main/engine.ts, src/shared/types.ts]
tests: yes
live: a non-Claude model was given one private and one ordinary pinned note on a real turn, 2026-12-02: it answered from the ordinary one and said the other was withheld. The `web-private` prompt: never. Audited 2026-10-30
reviewed: 2026-12-02
---
# The privacy boundary

Code: src/main/engine.ts (`trusts`, `handlingPrivate`, `call`), src/shared/types.ts (`PRIVATE_SAFE`, `privateSafeRecipient`, `WITHHELD`).

## Rules

- Private memory and sealed replies go to Claude on an Anthropic endpoint and to nobody else. Test: "private memory and sealed replies are withheld from a non-Claude provider".
- A recipient is trusted by endpoint, not by label. Test: "a recipient is trusted by endpoint, not by provider label".
- Every tool refuses private data to a provider outside `PRIVATE_SAFE`. Test: "all non-Claude read tools block private data and filtered searches omit it".
- A private read seals the reply and keeps derived writes private, without locking the chat. Tests: "retrieved private context seals the reply but does not lock the chat", "a private read keeps derived writes private without locking the chat".
- A chat the user locks stays on Claude. Test: "a chat the user locks stays on Claude whatever the composer asks for".
- A private path is never handed to a subagent outside `PRIVATE_SAFE`. Test: "a private path cannot be handed to a non-Claude subagent".
- With private memory in context the web asks first, and a locked chat refuses. Test: "private memory in context: the web asks once per turn with the address shown; a locked chat refuses without asking".
- A rule drawn from a private chat is proposed public, with its origin noted. Test: "a rule derived from a private chat is proposed public, with its origin noted".

## How it works

### Privacy, and the ratchet to avoid

Privacy inherits downward in the tree, and the boundary sits **at the provider, not at the conversation**. A turn served by a provider that may not receive private memory gets private context entries stripped from its system prompt, sealed replies replaced by `WITHHELD` in its history, and private paths refused by the memory tools and by `delegateTask`. Nothing in the engine locks a chat.

The recipient is decided by `privateSafeRecipient`, not by the provider label: `PRIVATE_SAFE` is still the list, but `anthropicBaseUrl` is user-configurable, so a config pointed at a proxy or a compatible third party still calls itself `claude` while the bytes leave for somebody else — the label _and_ an `https` Anthropic host are required. And every check keys on `Engine.handlingPrivate`, the turn's state, rather than `Session.private`, the user's lock. Those were not the same thing: an unlocked chat that read a private node kept every non-Anthropic role available, and `orchestratorReasoning`, a `context: "brief"` role's session summary, and the session summary in the main envelope all carried private-derived material to them.

`Engine.trusts` is the one helper they all call, and `availableRoles` is the single gate again — delegation, councils, consults, reviewers and the auto-loop check all draw participants from it.

`Engine.call` is deny-first on that state. The main request is the one payload deliberately sent to an untrusted provider _filtered_ rather than refused, so it carries `ModelRequest.sanitized` to say the filtering was done on purpose; every other path fails closed with the purpose named. Do not add a `sanitized` to a call to make it work — filter the payload or send it to Claude.

That is the second design here, and the first one is worth recording because the failure was not obvious from reading it. Each individual rule was defensible; together they ratcheted. Every node under `/rules` loads into _every_ turn, so one private standing rule made every future chat private, whose compaction proposed more private rules, and the end state was a workspace where no cross-vendor council could ever convene -- which presented to the user as a lock button that could not be turned off and an Astra that never spoke.

Moving the boundary to the provider gets the same guarantee without the conversation having to absorb it: a chat can read a private note, send it to Claude only, and still seat ChatGPT and Gemini on the same council.

`Message.sealed` is what makes that safe. A reply written with private memory in context may quote it, so the reply text is itself private and is withheld from untrusted providers for the rest of the conversation -- the memory entry being stripped is not enough. Sealing is per turn (`Engine.handlingPrivate`) and covers retrieval, tool reads and subagent reads alike. `WITHHELD` says a turn was removed rather than leaving a hole: a model handed a gappy transcript invents what was there, and one told something was withheld asks. Session summaries, raw transcripts and derived decisions inherit it, so unlocking never retroactively exposes what was written while private memory was in play.

`Session.private` survives as a pure user control -- "this whole conversation stays on Claude" -- set only from the interface and reversible at any time, because nothing depends on it to hold the boundary. Two consequences are deliberate: a locked chat still drops every non-`PRIVATE_SAFE` role (the user asked for Claude only, so that is what they get), and a locked chat refuses `fetch_url` and `web_search` outright, because the model composes the address and there is nothing to strip from it.

An unlocked turn handling private memory is asked instead, with the address shown (`web-private`, see [execution-and-web](execution-and-web.md)): refusing there too was the first design, and it made a chat that had retrieved one private summary unable to reach the web at all. The user can read an address; the system prompt filter cannot.

So rules proposed by compaction are always `private: false`, whatever the chat they came from, with their origin noted in the summary; a proposal is inert until approved and its content is shown at approval, so anything sensitive can be dismissed rather than becoming a global rule. Session-derived decisions keep the chat's privacy, because they are facts about that chat rather than instructions for all of them. When a turn does withhold something, the routing reason names the nodes responsible and says the chat is not locked: a model answering with less than it was asked about, for reasons the user cannot see, is indistinguishable from a bug.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-privacy-boundary-history.md), moved out of this doc on 2026-12-02.
