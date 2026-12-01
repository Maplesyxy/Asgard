# 2026-10-30 — security audit: the boundaries that were not where they said they were

> Status: **completed** (the fixes below landed; what it left open is tracked in [../tech-debt-tracker.md](../tech-debt-tracker.md)). Moved verbatim from the root `PLAN.md` on 2026-12-01.

An external audit of the harness was worked through item by item. Each claim was
checked against the source before anything changed, because an audit that is
mostly right is the kind that gets a wrong item fixed too. One of its paths was
misspelled and one of its conclusions about a default was over-stated; the rest
held, and two findings turned out to be worse than reported.

**Private memory could reach other vendors through derived calls.** The request
filtering was real, but the gates around it keyed on `session.private` — the
user's lock — rather than on whether _this turn_ had touched private memory.
An unlocked chat that read a private node therefore kept every non-Anthropic
role available, and three channels carried private-derived material to them:
`orchestratorReasoning` (the orchestrator's own thinking that turn, in both
`delegate` and `consult` — the audit named one), the `brief` session summary
handed to a `context: "brief"` role, and the session summary appended to the
main envelope with no privacy check at all, even though compaction marks it
private once any reply in the conversation was sealed.

The fix moves every check onto `Engine.handlingPrivate` and through one helper,
`Engine.trusts`, so `availableRoles` is the single gate again — delegation,
councils, consults, reviewers and the auto-loop check all draw participants
from it. `Engine.call` became deny-first on the turn's state, and because the
main request is deliberately sent to an untrusted provider _filtered_, that one
payload carries `ModelRequest.sanitized` to say the filtering was done on
purpose. Anything else fails closed with the purpose named. The audit's last
point was the sharpest: `PRIVATE_SAFE` trusted the string `"claude"` while
`anthropicBaseUrl` can point anywhere, so `privateSafeRecipient` now requires
the label _and_ an `https` Anthropic host.

**The sandbox had an unsandboxed setup step.** `loginPath()` discovered PATH by
running `$SHELL -lic` outside any profile. Two faults in one flag string: `-i`
made it interactive, so `.zshrc` was sourced as well as the login files, and
running outside `sandbox-exec` meant all of that executed with the home
directory writable and the network open — before the isolated command it was
preparing for had started. It is now `-l` without `-i`, inside `probeProfile`:
no network, no writes, secret paths denied.

That profile was measured rather than reasoned about, and the first version was
wrong. Denying every write blocks `/dev/null`, which login files redirect to
constantly: nvm and Homebrew both failed partway and the discovered PATH came
back without node, brew or conda — the exact entries the probe exists to find.
Allowing the three devices recovers all of them with secrets, network and home
writes still denied, verified against this machine's own profile.

**A migration was turning code execution on.** `if (!("executionScope" in
stored) && merged.execution === false) merged.execution = true`. The reasoning
was that a config predating the scope key cannot hold a deliberate choice —
but in that build `false` was both the shipped default and the only shape an
opt-out could take, so the two are indistinguishable, and the migration
resolved the ambiguity by enabling code execution on the user's machine
without asking. A migration may fill in a key that was never written; it may
not reverse a stored value. The test that asserted the old behaviour was
rewritten rather than deleted, because what it asserted had become the bug.

Folder trust was also keyed on the session id alone, so an approval for one
folder with no network carried over to a different folder with the network on.
The key is now the three things the question was actually about.

**Self-improvement ran a coding agent without ever asking.** Approving a
proposal gates applying a diff; it does not gate the run that produced it, and
the run is the part that executes an agent and `npm test` under the user's
account from a gap the model recorded by itself. An automatic run now goes
through the same `ConsentRequest` seam as everything else that spends money or
runs code (`kind: "improve-run"`), and `index.ts` has one `askUser` handler
shared by the engine and the improver instead of two. `env()` was also
spreading all of `process.env` into the agent, handing it every provider
credential; anything matching a credential name is stripped. A git worktree is
source isolation and nothing more — an OS sandbox around the agent is the
stronger answer and is not what this is.

**The address filter had six live bypasses**, found by running them rather than
reading the regex: `fe80::` link-local (the pattern caught `fc`/`fd` and
stopped), IPv4-mapped IPv6 in both spellings, `100.64/10` carrier NAT,
`198.18/15`, `255.255.255.255` and `[::]`. The replacement classifies address
literals block by block for v4 and v6, and the integer and octal spellings of
loopback are folded by URL parsing before it sees them — also verified rather
than assumed. The lexical check is only half: a public _name_ aimed at
169.254.169.254 passes every pattern ever written, so `resolvesPublic` checks
what the name resolves to, on the first hop and every redirect. That narrows
DNS rebinding rather than closing it, since Node's fetch resolves again
itself; pinning would mean replacing undici's lookup. Stated, not implied.

The body cap was applied after `response.text()` had buffered the whole body,
and measured `String.length` — UTF-16 code units, not bytes. It now reads with
the cap applied as bytes arrive and cancels the stream, with a non-streaming
fallback for responses that expose no body.

Browserbase still passes `allowRedirects: true` and follows hops in its own
network, so this side sees neither the chain nor the final address. That is a
real gap and it is documented in place rather than papered over: it is not the
direct fetcher's gap, because a redirect resolved in Browserbase's
infrastructure cannot reach a service on _this_ machine. Closing it needs to
know what their 3xx response carries, which has not been read off the live
endpoint — the Brave error contract is why this codebase does not guess.

**Spend ceilings could be walked through.** The check read `turnSpend`, which
only moves when a call _returns_, so a turn fanning out to eight delegates in
one `Promise.all` passed all eight against the same stale total. Calls now
reserve a pessimistic hold before dispatch and release it when the real cost
is known. The daily ceiling was read once per turn from the call log, so a turn
beginning at $4.99 of a $5 day ran to any size; both ceilings are checked per
call now.

The first version of that change was wrong in a way the test suite caught
immediately: it added the next call's worst case to the trigger as well as to
the hold, and one Claude deep call reaches $0.60 at a 12k output ceiling —
already past the $0.50 default — so every first call of every turn asked for
approval. 62 tests failed. A hold is pessimistic on purpose; the trigger is
committed plus held, not speculation.

The unpriced-provider half is honest rather than solved. The ChatGPT, Gemini
and DeepSeek tables ship as zeros, so those calls are billed by the vendor and
counted as $0 here. Asking the user to approve each one was tried and was the
wrong instrument — it fires on every council, consult and auto-loop review, so
the effect of having no prices set was that cross-vendor meshing stopped
working rather than that spending got metered. `Engine.unmeteredProviders()`
reports which providers a session could not meter; shipping per-model default
prices is the actual fix and is still open.

**Retrieved memory was being shown once and then withheld.** `Engine.injected`
suppressed a summary it had already supplied, on the premise that the earlier
copy was still in the model's window. It was not: the memory envelope is built
into the request-local messages array and never written to the transcript,
which is what later turns are rebuilt from. So a retrieved summary went out on
one turn and was suppressed from then on while nothing in the prompt carried
it. The optimisation is gone and retrieval is recomputed every turn, which
costs what it cost before the optimisation existed. Deduplicating against the
prompt the model actually receives would need the envelope to be part of
replayed history, and it carries this turn's output checks and plan issues, so
that is a larger change than restoring correctness.

Two smaller ones: the escalation and high-stakes revision paths rebuilt
`issues` without `citationIssues`, so a revised answer was checked for format
and plan but not for whether its sources had been opened — and a revision is
exactly where a model told it was wrong reaches for a URL it has not read.
And `consult` wrote each vendor's reasoning into the sidechain node, which is
stored, against the one rule that has no exceptions; it stays in the turn's
result and is stripped from what goes to SQLite.

211 tests pass. Seven new ones assert the closed holes by name, including the
address-filter table, the endpoint check, the byte cap and both migration
directions.

### Still open from this audit

- **Shipped default prices** per configured non-Anthropic model, so ceilings
  bind those providers instead of reporting them unmetered.
- **An OS sandbox for the improver**, around the coding agent and the build
  commands. Consent is the "at minimum" the audit named, not the fix it asked
  for.
- **Browserbase redirect validation**, which needs the live 3xx contract.
- **A redacted tool-event ledger.** The saved transcript cannot replay a
  trajectory: tool-loop messages are request-local and the call ledger holds
  no tool inputs or outputs. The architecture claims an auditable trajectory
  and that claim is currently about the live turn, not the stored one.
- **The default-route inconsistency.** `singleLoop` defaults on and sends
  ordinary turns to the deep tier, so the documented "ordinary turns go to
  quick" describes the flag being off. Decide which the default optimises for
  and make the default, the Settings copy and AGENTS.md agree. A total
  context-token budget is missing too: pinned rules go in full and
  `retrievalLimit` caps item count, not prompt size.
- **Honest labels on the heuristics.** The ReAct check accepts any assistant
  text over two characters; information gain compares prediction strings after
  lowercasing; the posterior update uses one fixed confidence. These structure
  the work and are described in places as though they measure it.
- **The eval suite.** Eleven tasks, mostly substring grading, one aggregate
  number rather than the per-category breakdown this file asks for, and a dry
  transport whose token and cache figures are synthetic. It demonstrates
  plumbing. No performance claim here should be read as established until the
  live run exists.
