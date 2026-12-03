---
description: Cache-correct ordering, standing rules listed and recalled by subject, clearing in steps, compaction from a digest, strain
covers: [src/main/engine.ts, src/main/context.ts]
tests: yes
live: cache rate seen in live evals; stepped clearing on long real turns 2026-12-02 (which found that the `cleared` flag was being sent to the provider); rule recall run over a copy of the real memory 2026-12-02; digest and stepped clearing: never
reviewed: 2026-12-02
---
# Context, caching and compaction

Code: src/main/engine.ts (`run`, `compact`, `clearStaleResults`, `context`), src/main/context.ts.

## Rules

- The settled transcript is a byte-stable cached prefix, and what changes each turn comes after it. Test: "the settled transcript is a cacheable prefix and volatile context follows it".
- Clearing stale results moves in steps, so the prefix is identical between moves. Test: "clearing in steps leaves the prefix byte-identical between moves".
- The engine's notes on a message (`cache`, `cleared`) never reach a provider. Test: "a message whose results were cleared reaches a provider with no bookkeeping fields on it".
- A tool loop carries at most one rolling breakpoint. Test: "a long tool loop carries at most one rolling breakpoint".
- Another project's notes are not loaded unasked, and folders are never loaded. Tests: "a note pinned in one project is not loaded into another project's chats", "folders are never loaded as context entries".
- A rule that is not pinned is listed by title and recalled only into a conversation about its subject. Test: "a rule is recalled only into a conversation about its subject".
- The user's requests are kept verbatim through compaction. Test: "compaction keeps the request verbatim and drops the bulk".
- Automatic compaction makes no model call. Test: "a long conversation is folded by rules, with no model call".
- A failed compaction keeps the transcript and stays retryable. Test: "compaction failure preserves transcript and leaves session retryable".
- A command's output is condensed by rules before a model sees it, and the original is filed. Test: "a command's output is condensed before the orchestrator sees it, the original is filed, and a repeat is a marker".
- The strain note is for a conversation that keeps straining, not one heavy turn. Test: "the note is raised for a conversation that keeps straining, not one heavy turn".

## How it works

### Context and caching

Message order is cache-correct and must stay that way. The settled transcript is an append-only, byte-identical prefix; the breakpoint goes on its last block (`WireMessage.cache`, which the Anthropic transport turns into `cache_control` on that message's final content block). Everything regenerated per turn — the memory envelope, the new question, this turn's tool rounds — comes after it. Rendering the envelope first, as an earlier build did, changed the very first block every turn and made the whole transcript uncacheable. Four breakpoints is the hard limit: tools, system, the settled transcript, and one rolling breakpoint that follows the newest tool result so a long tool loop reads earlier rounds from cache.

Never mark more than one rolling message.

A retrieved node whose body is at most `INLINE_BODY_CHARS` (600) is sent whole; longer nodes are sent as their summary, labelled `SUMMARY:` under an envelope heading that says a summary is an abstract written at save time. The first eval that could fail found why: a node whose body said a freeze was extended to 19 November was retrieved as its older summary ("until 12 November") and all four configurations answered from the summary without opening the node.

Below the threshold the summary saves nothing worth having and can only be less current than its body; above it the label and the system prompt tell the model to `tree_read` before repeating a specific. Summaries written at save time are not re-derived when a body changes, so this is a standing hazard, not a one-off. Folders, skills, session nodes and raw transcripts are never marked, because their summary is a label rather than a digest of the body. The flag rides on every node summary the store returns. Nothing reads it yet: the memory envelope does not say which summaries are stale, which is the half still open.

The column is added to an existing database on open (`ALTER TABLE`, additive, so an older build still uses the file).

Retrieval is recomputed every turn, and the optimisation that is not here is worth recording. A map deduplicated summaries against "the live window" on the premise that a summary already sent was still in front of the model. It was not: the memory envelope is built into the request-local messages array and never written to the transcript, and later turns are rebuilt from the transcript. So a retrieved summary went out once and was suppressed from then on while nothing in the prompt carried it — the opposite of what the feature was for.

Do not reintroduce it without first making the envelope part of replayed history, which is a real change: it carries this turn's output checks and plan issues.

Within a turn, tool results older than `keepToolResults` are cleared to a pointer by `Engine.clearStaleResults`: the shape and `tool_use_id` survive so the transcript stays valid, but the body becomes a preview plus the sidechain path. It is the cheapest context primitive there is -- no inference -- and the measured one (Anthropic's cookbook reports peak context falling 335,279 -> 173,137 from clearing alone). It is also an in-place edit of an earlier message, which rewrites the cached prefix from that point and would break thinking-block binding without the `drop_block` setting described under Tiers.

Compaction keeps the user's requests **verbatim**, copied by the engine rather than passed through a model, and asks the worker only for what was done and what is open. A summarised request is a paraphrase, and the next turn would be answering the paraphrase.

A tool result larger than three times `toolOutputTokens` is digested by the worker tier against the task rather than truncated, because paging the raw result back in costs orchestrator round trips at full price. Smaller results are trimmed exactly as before, with no extra call. Automatic compaction keeps the last turns verbatim (`keepRecent`), and is deliberately not run more eagerly than the threshold demands: with the transcript cached at a tenth of input price, carrying it usually beats re-summarising it.

### Context work without a model

`Engine.clearStaleResults` takes a step (`CLEAR_STEP`, 4). Clearing one stale result every round rewrote an earlier message every round, so the cached prefix never survived two requests in a row. In steps, the boundary moves only once four more results have gone stale: between moves every request starts with the same bytes and reads them from cache, and the prefix changes once when it moves. Between `keepToolResults` and `keepToolResults + 3` results are verbatim at any time. This is the in-process half of the open item under Context and caching; `drop_block` is still needed for the request on which the boundary moves, and server-side context editing is still the complete answer.

Compaction of a slice larger than `DIGEST_OVER` characters is done from `digest()` rather than the raw transcript: files and paths named, what went wrong, decisions, commands shown, what was reported done, what is open, pages cited and where it stood, each line lifted from the assistant's replies as written, sections sharing a budget by weight. The worker reads a fraction of what the window held and is told the digest is quoted, not paraphrased. The user's requests still never pass through anything: the engine copies them. Ending a session still fails loudly, because there the user is asking for the proper record with decisions and preferences.

A command's output goes through `condense()` (`condense.ts`) before `compress` sees it, with no model: an output identical or near-identical (trigram Jaccard at least 0.85) to one printed earlier in the turn becomes a marker plus the lines that differ; lines that repeat, or differ only in a timestamp, hash, id or number, collapse to one with a count; above `toolOutputTokens` the lines kept are the ones with signal (error words, failing verdicts, file:line references, the command's own terms, then the rest in order) rather than the head; identifiers dropped with their lines (hashes, versions, ticket codes, long numbers) are listed at the end; and when all of that would save fewer than 24 tokens the output passes through untouched.

Lines that report an error or a failure never collapse. When a rule fired, the original is filed as a sidechain node and named in the result, and a reduction of nine tenths or more that kept under seven tenths of the paths and error lines says so, so the orchestrator opens the original before concluding. Tokens here are estimated by content class (dense output near two characters a token, prose near four), not `store.tokens`' flat bytes/3, because that estimate decides what is cut.

The pipeline is squeez's (claudioemmanuel/squeez, Apache-2.0), written here rather than run as its binary: the executor is the only runner, the isolated scope could not reach it, and its stash would hold a private turn's output in plain text outside the store.

`delegateTask` hands a subagent `mustMatch`: the paths, names, quoted strings, flags and numbers of the user's own latest request, copied by code. The task text is the orchestrator's, and a restated path is where a delegated job goes wrong without anyone seeing why. Withheld from an untrusted role on a turn handling private memory.

A research role whose request passes `RESEARCH_CONTEXT_TOKENS` is asked, on the same thread, for a hand-over (what is established with URL and quote, what is left, where to look), and a fresh context continues from the task plus that. At most `RESEARCH_HANDOVERS` per task and not in the last two rounds. One short call instead of every opened page being re-sent on every later round.

### What a turn loads without being asked

`Engine.context` builds three groups: the stable block (rules and pinned nodes), the chat's own project plan and recent decisions, and what retrieval finds for the question.

- **Relevance.** `Store.search` is an OR over every word of the query, so a node sharing "the" or "to" with the question matched, and the envelope was always full. Retrieval now searches on `contentWords` (common words and bare numbers dropped), and a question with four or more content words needs two of them in a node before it is retrieved. A short question is mostly its topic word, so one is enough there. A question made only of common words retrieves nothing.
- **Folders.** A folder is a place, not content. It was being loaded as an empty entry under its path.

The same chat now gets five entries. The search box and the `tree_search` tool are unchanged: they still match on any word, because there the user or the model asked.

### Standing rules: listed everywhere, loaded where they apply

One conversation's habits had become every conversation's.

What a turn gets now, in `Engine.context`:

- **A pinned rule** is always on, in full, in the cached block. Pinning is how the user says a rule is for everything. A private rule is treated the same way, because it cannot appear in a list that goes to any provider; as an entry of its own it is withheld from a provider that may not see it.
- **Every other rule** is one line in a list (`RULES_INDEX`): its path and title. The list is the same on every turn, so it sits in the cached block without disturbing it, and the model can open a rule with `tree_read`.
- **A rule's full text** is added to the turn's memory envelope only when the conversation is about what the rule is about. `recallRules` decides, with no model: the conversation and the rule must share at least two content words, and one of them has to be rare, meaning it appears in at most three in a hundred of everything in memory (never fewer than two items). Sharing "code" or "write" with a rule says nothing. At most `RULE_RECALL` rules are recalled.
- **"The conversation"** is the message that opened it, its project's name and the current message. So a follow-up such as "and the next one?" keeps the rules its conversation started with, and the recalled set is steady from turn to turn.

`MEMORY_HEADER` also tells the model that a rule applies only to the kind of request it is about, and `PREFERENCE_SCOPE` tells the model that writes proposed rules at the end of a session to start each one with when it applies, and to leave out what was only a request about that session's task.

This is the shape prominence-chan's agent uses for its long-term memory (`context.py` in github.com/prominence-chan/prominence-chan): nothing from long-term memory is in the prompt by default, the agent searches it when it needs to, and the one automatic recall (`recall_chat`) fires only on rare shared words.

What it costs: a general rule that is not pinned is now only a title unless the conversation shares its words. "Do not claim untested code was run" still reads as an instruction from its title; a rule with a vague title would not. Pin the ones that are for everything.

### Compaction by rules, and the tool record

Automatic compaction (`compactWriter: "rules"`, the default) makes no model call. The record is the user's requests verbatim, then `digest()` over the slice, and the same slice always gives the same bytes. This follows provenance-core's compaction, which measured a model-written narrative against the rules and found it faithful but shorter, slower and empty one time in six. `compactWriter: "model"` restores the worker-written summary described above. Ending a session always uses the model, because that is where decisions and preference proposals are drawn out for durable memory; it is given the records already written by rules as its prior summary.

What the rules can report depends on what was recorded, and the stored transcript holds text only. So each reply now carries `meta.actions`: one line per tool call (the tool, what it acted on, whether it worked, and for a command its exit code and last output line; an error's text for a failure). It is never sent to a provider. Those are provenance's sections, less the ones Asgard has no equivalent for (a harness-level plan tool; whole-file text). The brief is held to 16,000 characters and to three tenths of the window being folded.

Two differences from provenance are deliberate. Inside a turn, Asgard still clears stale tool results to a pointer rather than applying provenance's pruning rules (duplicate output, stale reads, head and tail of long output): results here are already trimmed or digested on the way in, and every cleared body is one `tree_read` away. And the action record holds targets and outcomes, not tool inputs and outputs, so it is a ledger of what happened and not yet a replayable trajectory.

### Attempt rounds

A closed attempt's tool rounds are removed from the request and filed, and a rendered record stands in for them. That is the one place a turn's own rounds are dropped by outcome and not by age; see [scored work](scored-work.md). It costs one miss on the rolling breakpoint per closed attempt and never touches the settled prefix.

### Strain

`strain()` scores each turn from facts the loop already has (largest prompt, characters cleared, rounds used, repeat hints, a raised or exhausted output budget, a failed compaction) and stores it in `Message.meta.strain`. Routine compaction is noted, not scored. The interface adds up the last three turns (`strained`, in `shared/types.ts` so both sides agree) and shows one line under the last reply when a conversation has outgrown its window. No model is involved.

## History

- [Dated findings, measurements and what was tried](../exec-plans/completed/2026-12-02-context-and-caching-history.md), moved out of this doc on 2026-12-02.
