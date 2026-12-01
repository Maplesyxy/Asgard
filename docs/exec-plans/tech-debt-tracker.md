# Tech-debt tracker

Everything known to be wrong, missing or unverified, in one place. An item leaves this file when it is fixed and the fix is verified, with the date, or when it is decided not to do it, with the reason.

Add to it the moment you notice something you are not fixing now. Say what would settle it: a debt nobody can tell is paid stays forever.

## Open

"Since" is the date of the plan or note an item was taken from. For #9 to #14 that date is approximate: they were carried over from notes rather than from a dated plan.

| # | Since | Domain | The debt | What would settle it |
| --- | --- | --- | --- | --- |
| 1 | 2026-09-25 | Providers | Milestones M3 and M4 of the [initial build](active/2026-09-25-initial-build.md) are unchecked: a real round-trip to both providers with no keys in logs or renderer data, and live cached tokens above zero on a second eligible call | Run each live, write the evidence beside the checkbox, tick it |
| 2 | 2026-10-30 | Consent and spend | Non-Anthropic providers ship with all-zero price tables, so their calls are counted at $0 and no ceiling binds them | Shipped default prices per configured model, or a blocking prompt to enter them |
| 3 | 2026-10-30 | Self-improvement | The coding agent and the build commands run with the user's own permissions. A worktree isolates source, not the OS. Consent before an automatic run is the minimum, not the fix | An OS sandbox around the agent and `npm test` |
| 4 | 2026-10-30 | Execution and the web | Browserbase redirect validation is missing: a remote browser follows redirects the address filter never sees | Read the live 3xx contract, then validate every hop as `web.ts` does |
| 5 | 2026-10-30 | Engine | No stored tool-event ledger. Tool-loop messages are request-local and the call log holds no tool inputs or outputs, so a trajectory cannot be replayed or audited after the turn | Partly paid 2026-12-01: each reply stores `meta.actions` (tool, target, outcome). Still missing: inputs and outputs, redacted, enough to replay |
| 6 | 2026-10-30 | Context | No total context-token budget: pinned rules go in whole and `retrievalLimit` caps the number of items, not the prompt size | A token budget across the stable block and the memory envelope. Retrieval was scoped to the chat's project and tightened on 2026-12-01, which cut the envelope sharply but is not a budget |
| 7 | 2026-10-30 | Reasoning loop | Heuristics are described as measurements: the ReAct check accepts any text over two characters, information gain compares lowercased prediction strings, the posterior update uses one fixed confidence | Either make them measure, or relabel them in the tool descriptions and docs |
| 8 | 2026-10-30 | Measuring | The eval suites are small (11 and 12 tasks), mostly substring-graded, and the first is at the ceiling for every configuration | A suite the quick tier fails often enough to tell two configurations apart |
| 9 | 2026-10-25 | Context and caching | `clearStaleResults` still edits history in place when its boundary moves, which needs the `drop_block` thinking-binding workaround. Stepped clearing (2026-12-01) made it rare, not gone | Wire Anthropic's server-side context editing (`clear_tool_uses`), off on advised requests |
| 10 | 2026-10-25 | Providers | `@anthropic-ai/sdk` is 0.78; current is a major version ahead. Refusal fields are read untyped | Its own upgrade task, with the transport tests as the gate |
| 11 | 2026-10-30 | Context | A node's summary is written at save time and not re-derived when the body changes, so a retrieved summary can be older than its node | Re-derive on write, or mark stale summaries |
| 12 | 2026-10-30 | Execution and the web | DNS rebinding is narrowed, not closed: the name is validated, then fetch resolves it again | Pin the validated address in the fetch lookup |
| 13 | 2026-10-26 | Execution and the web | Browserbase has never been called live | One recorded live fetch through both of its paths |
| 14 | 2026-10-25 | Self-improvement | One real run happened on 2026-12-01 (a `report_gap` about terminal commands): the agent, the checks and the proposal worked, the apply step did not and damaged the checkout (see Closed). Its change was applied by hand afterwards. No run has yet gone from gap to applied on its own | Press "Improve now" on the next gap with the fixed build and write it up |
| 15 | 2026-12-01 | Free pool | No keyed provider has been called (the keyless gateway was, 2026-12-01). The keyed providers' model ids and limits are provenance-core's list of 2026-11-23, unchecked | Add one key, run "Test the pool", send a turn; correct the catalog from what answers |
| 16 | 2026-12-01 | Renderer | No interaction tests at all. The free-pool card was driven once by hand-written script on 2026-12-01 and works; the strain note has never been seen rendered | A first renderer test that opens Settings and asserts the cards; until then, open them by hand once |
| 17 | 2026-12-01 | Self-improvement | The improvement trial cannot catch a change that breaks the app before `bootCheck` runs (a syntax error in the main bundle), and does not apply to a packaged app | A small supervisor outside the app process. Narrowed 2026-12-01: an in-app supervisor reviews changes before auto-apply, restarts happen when idle, and the trial now covers an installed app; a build that cannot start is still uncaught |
| 18 | 2026-12-01 | Reasoning loop | Reviewer checks, digest compaction, stepped clearing, researcher hand-over: all tested against scripted transports, none exercised on a real turn | A live high-stakes turn that runs commands; a long live session that compacts |
| 19 | 2026-12-01 | Headless | Nothing uses the headless port yet, and no real turn has gone through it | Route Kronos through it, or one manual `POST /v1/send` with a key stored |
| 20 | 2026-12-01 | Packaging | An installed build older than the data it opens now stops with a plain message, but only builds from 2026.12.1 on have that message; the installer is unsigned and not notarized | Nothing to do for old builds beyond replacing them; signing needs a Developer ID |
| 21 | 2026-12-01 | Engine | `engine.ts` is over 5,200 lines | Split by domain along the lines of the design docs, with no behaviour change |
| 22 | 2026-12-01 | Self-improvement | Doc gardening has only ever run its scan. No agent run has been made on a `docs` gap. Pull requests for its changes are built and tested against a local bare repository, but `gh pr create` has never run from the app, and the docs tree is not on the GitHub remote yet, so every attempt will be refused until the branch is pushed | Push the branch; one real `docs` run with `docGardenPr` on; read the proposal and the pull request |
| 23 | 2026-12-01 | Subagents | Best-first `explore` steers by each worker's self-reported confidence and has never run on a real turn; nothing shows it reaches as good a branch as working the whole tree | One live run on a real step-by-step problem; then score branches with a measured probe where execution is on, and compare against the full tree on a small case |

## Closed

| Since | Closed | The debt | How |
| --- | --- | --- | --- |
| 2026-10-30 | 2026-10-31 | `singleLoop` defaulted on, so "ordinary turns go to the quick tier" described the flag being off | Default turned off after 23 tasks x 3 runs showed the deep tier matching the quick tier at 7x the cost. See [quick by default](completed/2026-10-31-quick-by-default.md). The context-token budget half of that audit item is still open as #6 |
| 2026-12-01 | 2026-12-01 | Applying an improvement could reset uncommitted files to their last commit (`git apply --3way` on a dirty tree), and every diff carried the symlinked `node_modules`, so the plain apply always failed first | Checked plain apply only; `node_modules` excluded from the diff; two regression tests on a dirty repository. Found by the first real run, which did overwrite two files; both recovered from the run's snapshot |
| 2026-12-01 | 2026-12-01 | Copy buttons did nothing: the page is denied every browser permission, clipboard included | Copy goes through main (`copyText`) |
| 2026-12-01 | 2026-12-01 | Opening a conversation showed its top, not its latest message | The thread jumps to the end whenever the open conversation changes |
| 2026-12-01 | 2026-12-01 | An old installed build crashed every screen with a raw schema error on settings a newer build had written | `SettingsStore.get` now names the cause and stops without changing anything; a current installer was built |
