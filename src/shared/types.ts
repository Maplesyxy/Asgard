import { z } from "zod";
export const Kind = z.enum([
  "folder",
  "rule",
  "skill",
  "fact",
  "decision",
  "plan",
  "session",
  "summary",
  "artifact",
]);
export const Path = z
  .string()
  .max(500)
  .regex(
    /^\/(?:[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)?$/u,
    "Use absolute tree paths containing letters, numbers, - or _.",
  );
export const WriteNode = z
  .object({
    path: Path,
    kind: Kind,
    title: z.string().min(1).max(200),
    content: z.string().max(500000),
    summary: z.string().trim().min(1).max(1500),
    pinned: z.boolean().optional(),
    private: z.boolean().optional(),
    importance: z.number().int().min(1).max(5).optional(),
  })
  .strict();
export type NodeWrite = z.infer<typeof WriteNode>;
export interface TreeNode {
  id: string;
  parent_id: string | null;
  path: string;
  kind: z.infer<typeof Kind>;
  title: string;
  content: string;
  summary: string;
  tokens: number;
  pinned: number;
  private: number;
  importance: number;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
  /**
   * 1 when the body changed in a write that left the summary as it was, so
   * the summary may describe the old body. Cleared by a write that brings a
   * new summary. Absent on a row read by a build from before 2026-12-02.
   */
  summary_stale?: number;
}
export type NodeSummary = Omit<TreeNode, "content">;
/**
 * A named subagent. Roles are data, not code: the orchestrator picks one by id
 * when it delegates, and every one of them is editable in Settings.
 *
 * `context` follows the two subagent context modes: `isolated` gives a fresh
 * window holding only the task (so a verifier or a brainstorm partner is never
 * anchored by the orchestrator's reasoning), `brief` adds the conversation's
 * compacted summary for continuation work. Neither ever receives the raw
 * transcript -- a subagent must not be able to inflate the parent's context.
 *
 * `tools` is deny-first: `none` is a pure text worker, `read` adds the
 * read-only memory tools. A role can never hold a capability the orchestrator
 * does not already have; a role whose provider is not PRIVATE_SAFE is
 * unavailable in a chat the user locked, and in any chat is refused private
 * memory and given WITHHELD in place of sealed replies.
 */
export const RoleSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,39}$/, "Use a lowercase id, e.g. verifier."),
    name: z.string().trim().min(1).max(60),
    purpose: z.string().trim().min(1).max(300),
    provider: z.enum(["claude", "chatgpt", "gemini", "deepseek", "pool"]),
    /** Empty means the provider's configured model (worker tier for Claude). */
    model: z.string().trim().max(150),
    effort: z.enum(["low", "medium", "high", "max"]),
    context: z.enum(["isolated", "brief"]),
    /**
     * `none` is a pure text worker, `read` adds the read-only memory tools,
     * `research` adds web search and page fetching on top: the role works a
     * facet of a question itself and returns claims with sources.
     */
    tools: z.enum(["none", "read", "research"]),
    maxTokens: z.number().int().min(256).max(32000),
    /** Takes part in a council round when the orchestrator calls one. */
    council: z.boolean(),
  })
  .strict();
export type Role = z.infer<typeof RoleSchema>;
/**
 * Claude roles get 8192 output tokens: the worker tier is a thinking model
 * now, and adaptive thinking is drawn from the same budget as the answer.
 */
/**
 * Roles added after the first release. A stored config carries its own role
 * list, so these are appended on read when missing; a role the user deleted
 * is not resurrected because only ids listed here are ever backfilled, and
 * deleting one of these removes it again only until the next read.
 */
export const ADDED_ROLES = ["researcher"];
export const DEFAULT_ROLES: Role[] = [
  {
    id: "worker",
    name: "Worker",
    purpose:
      "Bulk reading, extraction, filtering and summarising over material the orchestrator supplies.",
    provider: "claude",
    model: "",
    effort: "medium",
    context: "isolated",
    tools: "none",
    maxTokens: 8192,
    council: false,
  },
  {
    id: "researcher",
    name: "Researcher",
    purpose:
      "Works one facet of a question on the web: searches, opens the pages that matter, and returns claims each with a source URL and a verbatim quote.",
    provider: "claude",
    model: "",
    effort: "medium",
    context: "isolated",
    tools: "research",
    maxTokens: 8192,
    council: false,
  },
  {
    id: "verifier",
    name: "Verifier",
    purpose:
      "Independently check a claim, result or answer. Runs with no knowledge of the orchestrator's reasoning so it cannot be anchored by it.",
    provider: "claude",
    model: "",
    effort: "high",
    context: "isolated",
    tools: "none",
    maxTokens: 8192,
    council: false,
  },
  {
    id: "critic",
    name: "Critic",
    purpose:
      "Adversarial second view in a council: argues the strongest case against the current direction.",
    provider: "claude",
    model: "",
    effort: "high",
    context: "isolated",
    tools: "read",
    maxTokens: 8192,
    council: true,
  },
  {
    id: "strategist",
    name: "Strategist",
    purpose:
      "A second opinion from a different vendor in a council: frames the problem independently before seeing anyone else's view.",
    provider: "chatgpt",
    model: "",
    effort: "high",
    context: "isolated",
    tools: "none",
    maxTokens: 4096,
    council: true,
  },
  {
    id: "analyst",
    name: "Analyst",
    purpose:
      "A third vendor in a council: reads the question literally and says what the evidence actually supports, without elaborating.",
    provider: "gemini",
    model: "",
    effort: "medium",
    context: "isolated",
    tools: "none",
    maxTokens: 4096,
    council: true,
  },
  {
    id: "contrarian",
    name: "Contrarian",
    purpose:
      "A fourth vendor in a council: argues the position the others are least likely to take, and names what would have to be true for it to win.",
    provider: "deepseek",
    model: "",
    effort: "high",
    context: "isolated",
    tools: "none",
    maxTokens: 4096,
    council: true,
  },
];
const Price = z
  .object({
    input: z.number().min(0).max(10000),
    cached: z.number().min(0).max(10000),
    cacheWrite: z.number().min(0).max(10000),
    output: z.number().min(0).max(10000),
  })
  .strict();
const endpoint = z
  .string()
  .url()
  .refine((s) => {
    const u = new URL(s);
    return (
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" &&
          ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)))
    );
  }, "Use HTTPS (or HTTP on localhost), without credentials or query parameters.");
export const SettingsSchema = z
  .object({
    /** Orchestrator: deep research turns, escalation and final answers (Fable 5.1). */
    anthropicModel: z.string().trim().min(1).max(150),
    /** Quick tier: ordinary turns when deep research is off (Sonnet 5). */
    anthropicQuickModel: z.string().trim().min(1).max(150),
    /** Worker tier: delegated sub-tasks, digests and compaction (Opus 5). */
    anthropicWorkerModel: z.string().trim().min(1).max(150),
    anthropicBaseUrl: endpoint,
    openaiModel: z.string().trim().max(150),
    openaiBaseUrl: endpoint,
    deepseekModel: z.string().trim().max(150),
    deepseekBaseUrl: endpoint,
    geminiModel: z.string().trim().max(150),
    geminiBaseUrl: endpoint,
    easyMaxTokens: z.number().int().min(256).max(32000),
    hardMaxTokens: z.number().int().min(2048).max(64000),
    compactionThreshold: z.number().int().min(2000).max(200000),
    toolOutputTokens: z.number().int().min(256).max(8000),
    retrievalLimit: z.number().int().min(1).max(30),
    thinking: z.boolean(),
    effort: z.enum(["low", "medium", "high", "max"]),
    /**
     * What one turn may spend before asking. 0 removes the ceiling. Asking
     * again at each further multiple, so a long turn cannot drift past it.
     */
    spendPerTurn: z.number().min(0).max(1000),
    /** What all turns may spend in a day before asking. 0 removes it. */
    spendPerDay: z.number().min(0).max(10000),
    /**
     * Sandboxed command execution. Off by default: it is the one capability
     * that runs code on this machine, and it should be a decision.
     */
    execution: z.boolean(),
    /**
     * Where commands run, and how far they can reach.
     *
     * Empty is the default and the strict one: commands run in a throwaway
     * directory that cannot read the home directory at all, which is right
     * for verifying a claim and useless for doing work. Home scope runs in a
     * path inside home. Full scope accepts any existing working directory;
     * macOS privacy controls still apply. Both deny credential paths and
     * startup persistence writes. The user chooses the path; the model cannot.
     */
    workspaceDir: z.string().max(400),
    /**
     * Where commands run. `home` (the default) runs in `workspaceDir` or home,
     * and reaches home files; `full` can reach paths allowed by macOS;
     * `isolated` runs in a throwaway directory that cannot see home. Protected
     * credentials and startup persistence files stay denied.
     */
    executionScope: z.enum(["isolated", "home", "full"]),
    /**
     * Whether commands in home/full scopes may use the network. On, so that
     * package managers, logins and pulls work the way they do in a terminal;
     * isolated stays offline whatever this says. The trust prompt names it.
     */
    commandNetwork: z.boolean(),
    /**
     * Directories searched for commands, colon-separated. Blank means the
     * login shell's PATH, read once per app run, so the tools a terminal can
     * find are the tools a command here can find.
     */
    commandPath: z.string().trim().max(2000),
    /**
     * Command prefixes that may run without asking, once the user has added
     * them. Everything else prompts. An allowlist rather than a denylist
     * because the set of dangerous commands is unbounded and the set of
     * boring ones is small and personal.
     */
    allowedCommands: z.array(z.string().trim().min(1).max(120)).max(60),
    /**
     * The local repo skill graph: a folder holding `tools/query.py` and a
     * `.venv`. Blank means `~/Documents/claude_projects/repo-skill-graph`
     * when that exists. The `skill_graph` tool and the rail button are
     * offered only while the folder is usable.
     */
    skillGraphDir: z.string().trim().max(400),
    /** Reading public web pages. Off by default; never allowed in a private chat. */
    webAccess: z.boolean(),
    /**
     * How pages are read: plain HTTP from this machine, or through
     * Browserbase (its proxy-network Fetch API first, a rendered browser
     * session when a page is blocked or empty without JavaScript).
     */
    pageFetcher: z.enum(["direct", "browserbase"]),
    /** Browserbase project id; optional, inferred from the API key when blank. */
    browserbaseProject: z.string().trim().max(100),
    /** Tool results kept verbatim in a turn; older ones keep only a pointer. */
    keepToolResults: z.number().int().min(1).max(20),
    /** Sub-tasks one deep-research turn may delegate. 0 disables delegation. */
    delegationLimit: z.number().int().min(0).max(12),
    /** Named subagents the orchestrator may delegate to. */
    roles: z.array(RoleSchema).max(12),
    /** Exchange rounds in a council: 1 is independent views only. */
    councilRounds: z.number().int().min(1).max(3),
    /** How many participants a council seats. Seats go to distinct vendors first. */
    councilSeats: z.number().int().min(2).max(5),
    /**
     * Self-improvement. `off`: gaps are logged only. `propose`: a coding
     * agent works each new gap in an isolated git worktree and the diff is
     * shown as a proposal for approval. `auto`: a proposal whose tests pass
     * is applied without asking (still logged and reversible with git).
     */
    /** Tool rounds one turn may take before it must answer. */
    toolRounds: z.number().int().min(1).max(60),
    /** Spend ceiling for one turn in dollars; 0 is no ceiling. */
    turnBudget: z.number().min(0).max(100),
    selfImprove: z.enum(["off", "propose", "auto"]),
    /** Asgard's own source checkout. Empty means the running app's path. */
    repoPath: z.string().max(500),
    /** Improvement runs allowed per day. 0 disables runs (gaps still log). */
    improveRunsPerDay: z.number().int().min(0).max(20),
    /**
     * Who writes the record when a long conversation is folded automatically.
     * `rules`: code alone, from the user's own words and the tool record --
     * no model call, the same bytes every time. `model`: the worker tier
     * also writes what was done and what is open. Ending a session always
     * uses the model, because that is where decisions and preferences are
     * drawn out for durable memory.
     */
    compactWriter: z.enum(["rules", "model"]),
    /**
     * Days between doc-gardening passes: a scan, with no model, for docs
     * that have stopped describing the code. Only a scan that finds
     * something starts an improvement run, and that run may only touch the
     * docs. 0 switches it off.
     */
    docGardenDays: z.number().int().min(0).max(90),
    /**
     * Notifications. `notifyDesktop` shows a line on this machine.
     * `notifyPhone` also publishes it to an ntfy topic, which is how it
     * reaches a phone or another computer: that is text leaving the machine,
     * so it is off until the user sets a topic and switches it on. The topic
     * is the only thing protecting what is sent to it.
     */
    notifyDesktop: z.boolean(),
    notifyPhone: z.boolean(),
    notifyServer: z.string().max(200),
    notifyTopic: z.string().max(80),
    /** Which events notify: a finished reply, a prompt waiting, a new best score. */
    notifyDone: z.boolean(),
    notifyApproval: z.boolean(),
    notifyBest: z.boolean(),
    /** Only when the window is not in front. */
    notifyAway: z.boolean(),
    /**
     * Also push a doc-gardening change to the GitHub remote as a branch and
     * open a pull request for it. Asked for each time, and only the docs
     * change is pushed: never the checkout's own unpushed commits.
     */
    docGardenPr: z.boolean(),
    /**
     * The free pool: the lowest catalog score a pooled model may have to serve
     * each tier. A request is never answered by a model under its floor --
     * when nothing at that strength has capacity the call fails and says so,
     * rather than a weaker model answering in its place.
     */
    poolFloor: z
      .object({
        deep: z.number().int().min(0).max(100),
        quick: z.number().int().min(0).max(100),
        worker: z.number().int().min(0).max(100),
      })
      .strict(),
    /**
     * Include the Kilo gateway's keyless free models in the pool. On by
     * default, at the user's request (2026-12-01), so the pool works before
     * any key is added -- which is how the project it came from behaves.
     * Requests then go to a provider the user has no account with, and the
     * Settings card says so beside the switch that turns it off.
     */
    poolAnonymous: z.boolean(),
    anthropicPrice: Price,
    anthropicQuickPrice: Price,
    anthropicWorkerPrice: Price,
    openaiPrice: Price,
    deepseekPrice: Price,
    geminiPrice: Price,
  })
  .strict();
export type Settings = z.infer<typeof SettingsSchema>;
/**
 * Claude is the built-in reasoning layer: the model id, endpoint and published
 * per-million rates ship configured so a fresh install only needs a key. Every
 * value here stays editable in Settings.
 */
export const DEFAULT_SETTINGS: Settings = {
  // Fable 5.1 thinks and decides: deep research, escalation, final answers.
  // Sonnet 5 answers ordinary turns. Opus 5 does the bulk work the
  // orchestrator hands down -- delegated sub-tasks, digests, compaction.
  anthropicModel: "claude-fable-5-1",
  anthropicQuickModel: "claude-sonnet-5",
  anthropicWorkerModel: "claude-opus-5",
  anthropicBaseUrl: "https://api.anthropic.com",
  openaiModel: "gpt-4o",
  openaiBaseUrl: "https://api.openai.com/v1",
  deepseekModel: "",
  deepseekBaseUrl: "https://api.deepseek.com",
  geminiModel: "gemini-2.5-flash",
  geminiBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  easyMaxTokens: 4096,
  // Adaptive thinking draws from the same output budget as the answer, so a
  // small ceiling makes Claude spend everything on reasoning and return no
  // text at all. Streaming means a large ceiling costs nothing up front.
  // Output volume *is* latency: generation measured 68.5 tokens/second over
  // this project's own call history (r=0.998 against wall-clock), so a 32000
  // ceiling is a potential eight-minute turn. 12000 holds the common case
  // near three minutes, and the budget retry in Engine.answer still rescues
  // the rare reply that genuinely needs more room.
  hardMaxTokens: 12000,
  compactionThreshold: 40000,
  toolOutputTokens: 2000,
  retrievalLimit: 8,
  thinking: true,
  effort: "medium",
  spendPerTurn: 0.5,
  spendPerDay: 5,
  execution: true,
  workspaceDir: "",
  executionScope: "home",
  commandNetwork: true,
  commandPath: "",
  allowedCommands: [],
  skillGraphDir: "",
  webAccess: false,
  pageFetcher: "direct",
  browserbaseProject: "",
  keepToolResults: 4,
  delegationLimit: 6,
  roles: DEFAULT_ROLES,
  councilRounds: 2,
  councilSeats: 3,
  // Off: ordinary turns run on the quick tier. Measured 2026-10-30/31 over
  // 23 tasks x 3 runs: the deep tier matched the quick tier on every task at
  // 7x the cost and 2.5x the latency. Deep research and high stakes still
  // route to the deep tier when the user asks for them; this only decides
  // where an unmarked turn goes.
  toolRounds: 24,
  turnBudget: 0,
  selfImprove: "propose",
  repoPath: "",
  improveRunsPerDay: 3,
  docGardenDays: 7,
  notifyDesktop: true,
  notifyPhone: false,
  notifyServer: "https://ntfy.sh",
  notifyTopic: "",
  notifyDone: true,
  notifyApproval: true,
  notifyBest: true,
  notifyAway: true,
  docGardenPr: false,
  compactWriter: "rules",
  poolFloor: { deep: 82, quick: 76, worker: 62 },
  poolAnonymous: true,
  // Published per-million rates: Fable 5.1, Sonnet 5 and Opus 5. Cache writes
  // are 1.25x input; cache reads are a tenth of input, except Fable 5.1 where
  // they are $0.25 (a fortieth).
  anthropicPrice: { input: 10, cached: 0.25, cacheWrite: 12.5, output: 50 },
  anthropicQuickPrice: { input: 2, cached: 0.2, cacheWrite: 2.5, output: 10 },
  anthropicWorkerPrice: { input: 5, cached: 0.5, cacheWrite: 6.25, output: 25 },
  openaiPrice: { input: 0, cached: 0, cacheWrite: 0, output: 0 },
  deepseekPrice: { input: 0, cached: 0, cacheWrite: 0, output: 0 },
  geminiPrice: { input: 0, cached: 0, cacheWrite: 0, output: 0 },
};
/**
 * Orchestrator ids this app shipped as a default and later replaced. Opus 5.5
 * is a current model, not a retired one: a stored value is moved to Fable 5.1
 * only because it was once this app's default, so a user who types it back in
 * after the migration keeps it (the migration runs on the stored config, and
 * Settings writes what the user chose).
 */
export const RETIRED_ANTHROPIC_MODELS = ["claude-opus-5-5"];
/**
 * Values this app shipped as defaults and has since replaced. A stored config
 * still holding one of them is carrying an old default rather than a choice,
 * so it is migrated on read; anything else the user set is left alone.
 */
export const RETIRED_DEFAULTS: Partial<Record<keyof Settings, unknown[]>> = {
  // 8192 let reasoning exhaust the budget before any text; 32000 replaced it
  // and turned that into eight-minute turns. Both were defaults this app
  // shipped, so both move forward.
  hardMaxTokens: [8192, 32000],
  easyMaxTokens: [2048],
  effort: ["high"],
  // Opus 5 used to orchestrate. A config still holding it is carrying the old
  // default, so the orchestrator moves to Fable 5.1 along with its price
  // table. The worker is deliberately not migrated: a stored Haiku worker is
  // cheaper than the new Opus default and may well be a choice.
  anthropicModel: ["claude-opus-5"],
  // The first release shipped an all-zero Anthropic price table, which made
  // every Claude call show as free on the dashboard; the next shipped Opus 5
  // rates for the orchestrator.
  anthropicPrice: [
    { input: 0, cached: 0, cacheWrite: 0, output: 0 },
    { input: 5, cached: 0.5, cacheWrite: 6.25, output: 25 },
  ],
};
/**
 * Settings keys that were removed along with their feature. A config written
 * by an older build still carries them, and the schema is strict, so they are
 * dropped on read instead of being reported as a newer build's settings.
 * `singleLoop` and `advisorMesh` went on 2026-12-01: measured live, the mesh
 * beat nothing at twelve times the cost and one loop matched the quick tier
 * at seven times the cost. `loopLimit` and `loopBudget` went on 2026-12-04:
 * auto-loop now ends only when review is satisfied or the user stops it.
 */
export const RETIRED_KEYS = [
  "singleLoop",
  "advisorMesh",
  "loopLimit",
  "loopBudget",
];
export type Provider = "claude" | "chatgpt" | "gemini" | "deepseek" | "pool";
/**
 * Which Claude model a call runs on. `deep` orchestrates and writes final
 * answers, `quick` handles ordinary turns, `worker` runs delegated sub-tasks,
 * digests and compaction. All three are Anthropic, so the mesh keeps working
 * inside a private chat where no other provider is allowed.
 */
export type Tier = "deep" | "quick" | "worker";
export const TIER_LABEL: Record<Tier, string> = {
  deep: "Deep",
  quick: "Quick",
  worker: "Worker",
};
/** Claude models offered in Settings; any other id can be typed in. */
export const CLAUDE_MODELS = [
  "claude-fable-5-1",
  "claude-opus-5",
  "claude-sonnet-5",
  "claude-haiku-4-5",
];
export const PROVIDERS: Provider[] = [
  "claude",
  "chatgpt",
  "gemini",
  "deepseek",
  "pool",
];
export const PROVIDER_LABEL: Record<Provider, string> = {
  claude: "Claude",
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  deepseek: "DeepSeek",
  pool: "Free pool",
};
/**
 * Credential slots of the free pool, one per pooled provider. One key each,
 * from the user's own account: the pool spreads work across providers, it
 * does not stack accounts at one provider to get round that provider's cap.
 */
export const POOL_SLOTS = [
  "groq",
  "openrouter",
  "nvidia",
  "sambanova",
  "cohere",
  "zai",
  "requesty",
] as const;
export type PoolSlot = (typeof POOL_SLOTS)[number];
/**
 * Credential slot name in the encrypted settings envelope, per provider. The
 * pool has no single slot: it is usable when any pooled provider has a key.
 */
export const CREDENTIAL: Record<
  Exclude<Provider, "pool">,
  "anthropic" | "openai" | "deepseek" | "gemini"
> = {
  claude: "anthropic",
  chatgpt: "openai",
  deepseek: "deepseek",
  gemini: "gemini",
};
/**
 * Providers that may receive private memory, or any reply derived from it.
 *
 * This is the privacy boundary, and it sits at the provider rather than at the
 * conversation. A turn served by a provider outside this list gets private
 * context entries stripped from its system prompt, sealed replies replaced by
 * WITHHELD in its history, and private paths refused by the memory tools --
 * so an ordinary chat can touch a private note and still convene a
 * cross-vendor council, with the note going only to Claude.
 */
export const PRIVATE_SAFE: Provider[] = ["claude"];
/**
 * Whether a recipient may receive private memory. The provider label is not
 * enough on its own: `anthropicBaseUrl` is user-configurable, so a config
 * pointed at a proxy or an Anthropic-compatible third party still calls
 * itself "claude" while the bytes leave for somebody else. A recipient is
 * trusted only when the label is in PRIVATE_SAFE *and* the address it
 * resolves to is Anthropic's own. An unparseable or plaintext URL is
 * untrusted, because the alternative is trusting a value nobody could read.
 */
export function privateSafeRecipient(
  provider: Provider,
  anthropicBaseUrl: string,
) {
  if (!PRIVATE_SAFE.includes(provider)) return false;
  if (provider !== "claude") return true;
  try {
    const u = new URL(anthropicBaseUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return host === "api.anthropic.com" || host.endsWith(".anthropic.com");
  } catch {
    return false;
  }
}
/**
 * Stands in for a reply that drew on private memory, for providers that may
 * not receive it. It says that something was removed rather than leaving a
 * gap: a model given a transcript with holes in it will invent what was
 * there, and one told a turn was withheld will ask or work around it.
 */
export const WITHHELD =
  "[An earlier reply in this conversation drew on the user's private memory and has been withheld from you. Do not guess what it said; ask if you need it.]";
/**
 * Providers auto routing is allowed to pick. ChatGPT and DeepSeek are reachable
 * only when the user explicitly selects them in the composer.
 */
export const AUTO_ROUTED: Provider[] = ["claude", "gemini"];
export const Checks = z
  .object({
    format: z.enum(["text", "json"]).default("text"),
    jsonSchema: z.record(z.unknown()).optional(),
    requiredText: z.array(z.string().min(1).max(500)).max(20).default([]),
  })
  .strict();
export type Checks = z.infer<typeof Checks>;
/**
 * A user-dropped file, folder entry or zip member after main has read and
 * decoded it. The extracted text never crosses to the renderer: the renderer
 * holds only these descriptors and echoes `id` back on send. `kind` tells the
 * interface whether it became text, an image or a PDF document block.
 */
export interface Attachment {
  id: string;
  name: string;
  label: string;
  bytes: number;
  kind: "text" | "image" | "pdf";
  included: boolean;
  reason?: string;
  truncated: boolean;
}
export const SendSchema = z.object({
  sessionId: z.string().uuid(),
  text: z.string().trim().min(1).max(150000),
  route: z.enum(["auto", "claude", "chatgpt", "gemini", "deepseek", "pool"]),
  /**
   * Deep research: the orchestrator model answers and may delegate sub-tasks
   * to subagents. Off, an ordinary turn runs on the quick tier alone.
   */
  deepResearch: z.boolean().default(false),
  /** Branching: compare approaches and run pre-registered experiments. */
  branching: z.boolean().default(false),
  /** Meshing: convene a council so the models argue it out with each other. */
  meshing: z.boolean().default(false),
  /**
   * Keep going without being asked: after each answer an independent reviewer
   * decides whether the request is actually met, and the unmet parts become
   * the next turn, until it is satisfied or a limit stops it.
   */
  autoLoop: z.boolean().default(false),
  /** Set by the loop itself on the turns it generates; never by the user. */
  auto: z.boolean().default(false),
  highStakes: z.boolean(),
  checks: Checks,
  attachmentIds: z.array(z.string().uuid()).max(40).default([]),
});
/** Parsed request as main sees it, with schema defaults applied. */
export type SendRequest = z.infer<typeof SendSchema>;
/** Request as a caller supplies it; fields with schema defaults are optional. */
export type SendInput = z.input<typeof SendSchema>;
/**
 * Incremental progress for the request in flight. Emitted from main to the one
 * trusted renderer frame while `send` is pending; never stored.
 */
export type StreamEvent =
  | { sessionId: string; type: "text" | "thinking"; text: string }
  | {
      sessionId: string;
      type: "improve";
      gapId: string;
      stage:
        | "started"
        | "progress"
        | "proposed"
        | "applied"
        | "rebuilt"
        | "failed"
        // The user was asked before an unattended run and said no. Not a
        // failure: the gap stays open and can be run by hand.
        | "declined";
      text: string;
    }
  | { sessionId: string; type: "stage"; stage: string; provider?: Provider }
  | { sessionId: string; type: "tool"; name: string }
  | { sessionId: string; type: "delegated"; task: string; done: boolean }
  | {
      sessionId: string;
      type: "loop";
      iteration: number;
      limit?: number;
      satisfactory: boolean;
      reason: string;
    }
  | {
      sessionId: string;
      type: "council";
      role: string;
      round: number;
      done: boolean;
    }
  | { sessionId: string; type: "done" };
export interface Message {
  role: "user" | "assistant";
  content: string;
  at: string;
  /**
   * Provider thinking/reasoning for the most recent reply, in memory only.
   * `Store.saveSession` strips this before writing the transcript, so it is
   * never persisted and never replayed back to a provider.
   */
  reasoning?: string;
  /** True when the auto-loop wrote this turn rather than the user. */
  auto?: boolean;
  /**
   * This reply was produced with private memory in context, so its text may
   * carry private material. It is withheld from any request to a provider
   * outside PRIVATE_SAFE and replaced by WITHHELD, which keeps the guarantee
   * without locking the conversation. Set by the engine, never by the user.
   */
  sealed?: boolean;
  attachments?: Attachment[];
  meta?: {
    model: string;
    provider: Provider;
    tier?: Tier;
    /** Sub-tasks delegated to subagents for this answer. */
    delegated?: number;
    /** Roles that took part in a council for this answer. */
    council?: string[];
    tokens: number;
    cost: number;
    verified: boolean;
    issues: string[];
    reason: string;
    escalated: boolean;
    /**
     * How hard this turn pressed on its context, scored without a model. The
     * interface adds the last few up and says so when a conversation has
     * outgrown its window, instead of letting it degrade quietly.
     */
    strain?: { score: number; reasons: string[] };
    /**
     * What this turn did through tools: what it changed, ran and read, and
     * what failed. The transcript holds text only, so this is what a later
     * compaction builds its record from. Never sent to a provider.
     */
    actions?: { tool: string; target: string; ok: boolean; note?: string }[];
    /** Reviewer-proposed commands the harness ran itself, with exit codes. */
    checks?: { claim: string; command: string; exitCode: number | null }[];
  };
}
/**
 * Whether to say so. The last three turns together, with the latest pulling
 * its weight, or one recent turn that was plainly out of room -- so a single
 * heavy turn in an otherwise easy conversation does not raise it, and a
 * conversation that has been straining for a while does.
 */
export function strained(recent: { score: number }[]) {
  const last = recent.slice(-3).map((r) => r.score);
  if (!last.length) return false;
  const sum = last.reduce((a, b) => a + b, 0);
  return (
    (sum >= 4 && last[last.length - 1] >= 2) ||
    last.slice(-2).some((s) => s >= 3)
  );
}
export interface Session {
  id: string;
  date: string;
  title: string;
  project: string;
  /**
   * Set by the user, and only by the user: this whole conversation stays on
   * Claude. Nothing in the engine turns it on, which is the point -- the
   * privacy boundary is enforced per provider (see WITHHELD and
   * `Message.sealed`), so touching a private note no longer has to lock the
   * conversation to keep the guarantee. It is a two-way switch.
   */
  private: boolean;
  ended: boolean;
  messages: Message[];
  compacted: number;
  context: ContextEntry[];
}
export interface ContextEntry {
  path: string;
  mode: "full" | "summary";
  /** Rules and pinned nodes: always full, rendered in the stable block. */
  stable?: boolean;
  tokens: number;
  private: boolean;
  content: string;
}
export interface Proposal {
  id: string;
  action: string;
  payload: string;
  created_at: string;
}
/**
 * Something Asgard could not do, or did badly. Recorded from four places: the
 * model's own `report_gap` tool, an attachment that had to be skipped, an
 * auto-loop that ended unsatisfied, and the user flagging a reply. The
 * improver turns open gaps into proposals.
 */
export type GapKind =
  | "model_reported"
  | "attachment"
  | "unsatisfied"
  | "user_reported"
  // Recorded by the doc gardener when the knowledge base has drifted from
  // the code. Worked by the improver under a docs-only prompt.
  | "docs";
export type GapStatus =
  "open" | "working" | "proposed" | "applied" | "failed" | "dismissed";
export interface Gap {
  id: string;
  created_at: string;
  updated_at: string;
  session: string | null;
  kind: GapKind;
  title: string;
  detail: string;
  fingerprint: string;
  count: number;
  status: GapStatus;
  branch: string | null;
  worktree: string | null;
  /** The improver's own account of what it changed. */
  summary: string;
  /** Unified diff of the proposed change, for review. */
  diff: string;
  /** Result of the independent typecheck + test run on the change. */
  tests: string;
  /** Tail of the coding agent's output. */
  log: string;
  proposal_id: string | null;
  run_at: string | null;
}
export interface CallRecord {
  id?: string;
  timestamp?: string;
  session: string;
  model: string;
  provider: Provider;
  tier: string;
  reason: string;
  input_tokens: number;
  cached_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  cost: number;
  latency: number;
  verification: string;
  escalated: number;
}
export interface Dashboard {
  calls: number;
  cost: number;
  input: number;
  cached: number;
  output: number;
  latency: number;
  escalationRate: number;
  cacheRate: number;
  routes: { provider: string; count: number }[];
  days: { day: string; cost: number; calls: number }[];
  recent: CallRecord[];
}
export interface State {
  nodes: NodeSummary[];
  sessions: Session[];
  proposals: Proposal[];
  gaps: Gap[];
  /** Pinned chats (ids) and projects (paths), oldest pin first. */
  pins: string[];
}
/**
 * Something the harness will not do without being told to. Every field is
 * there to answer a question the user would otherwise have to ask: what is
 * this for, how will it be done, and what happens if I say no.
 */
export interface ConsentRequest {
  kind:
    | "trust-folder"
    | "run-after-web"
    | "run-command"
    | "restore-checkpoint"
    | "improve-run"
    | "push-docs"
    | "spend-turn"
    | "spend-day"
    // The model wants to send an address or a search query out while private
    // memory is in this turn's context. The address is shown verbatim.
    | "web-private"
    // Adding a repository or a website to the local skill graph, and setting
    // a verdict that makes an entry recommendable. The user asked to be asked
    // every time.
    | "skill-graph-add"
    | "skill-graph-curate"
    // A page served from this machine, opened in a window of its own.
    | "show-page"
    // A turn that will start by itself later, and the check command that
    // runs before it without asking each time. Both are shown in full.
    | "schedule-add";
  /** What is being asked for, in a few words. */
  title: string;
  /** How it will go about it, concretely. */
  detail: string;
  /** What happens if this is refused. */
  ifDeclined: string;
  /** Money already spent, where the request is about cost. */
  spent?: number;
  limit?: number;
}
/**
 * The answer to a consent request. `"always"` is offered only for
 * `run-command`: run this one and stop asking for the rest of the
 * conversation. Everything else is yes or no, and no is the default.
 */
export type Consent = boolean | "always";
export type KeyPresence = Record<
  | "anthropic"
  | "openai"
  | "deepseek"
  | "gemini"
  | "brave"
  | "browserbase"
  | PoolSlot,
  boolean
>;
/** One pooled provider as Settings shows it. Never carries a key. */
export interface PoolStatusRow {
  id: string;
  name: string;
  slot: PoolSlot | "gemini" | null;
  keyPage: string;
  note: string;
  models: { model: string; score: number }[];
  state: "ready" | "resting" | "rejected" | "no-key" | "off";
  reason: string;
}
export interface API {
  state(): Promise<State>;
  read(path: string): Promise<TreeNode>;
  search(query: string): Promise<NodeSummary[]>;
  write(node: NodeWrite): Promise<void>;
  move(path: string, parent: string): Promise<void>;
  archive(path: string): Promise<void>;
  settings(): Promise<{
    values: Settings;
    keys: KeyPresence;
    secureStorage: boolean;
    /** The free pool's providers and whether each can be used right now. */
    pool: PoolStatusRow[];
  }>;
  saveSettings(
    values: Settings,
    keys: Partial<Record<keyof KeyPresence, string>>,
  ): Promise<void>;
  newSession(project: string, isPrivate: boolean): Promise<Session>;
  /** Makes a project folder, or finds the one already named that. Returns its path. */
  newProject(name: string): Promise<string>;
  /** Removes a project folder: its chats become plain chats, its notes are archived. */
  deleteProject(path: string): Promise<void>;
  /** Pins or unpins a chat (id) or a project (path) in the side bar. */
  setPinned(id: string, value: boolean): Promise<void>;
  /**
   * Opens the local skill graph page in its own sandboxed window. Says why
   * when it cannot (no folder, no page).
   */
  openSkillGraph(): Promise<{ opened: boolean; reason: string }>;
  /** Locks or unlocks a chat to Claude. Works in both directions. */
  setPrivate(id: string, value: boolean): Promise<{ private: boolean }>;
  send(req: SendInput): Promise<Session>;
  /** Abort the request in flight. Resolves whether or not one was running. */
  cancel(sessionId?: string): Promise<void>;
  endSession(id: string): Promise<Session>;
  deleteSession(id: string): Promise<void>;
  renameSession(id: string, title: string): Promise<void>;
  /** Branch a chat at a message index; returns the new session. */
  forkSession(id: string, upTo: number): Promise<Session>;
  decide(id: string, accept: boolean): Promise<void>;
  /** The user says a reply did not work; logged as a gap for the improver. */
  reportGap(sessionId: string | null, detail: string): Promise<void>;
  /** Start an improvement run for an open gap now. Progress streams back. */
  improve(gapId: string): Promise<void>;
  dismissGap(gapId: string): Promise<void>;
  /** Restart the app to pick up an applied improvement (dev builds). */
  relaunch(): Promise<void>;
  /** Re-import skill files from the data directory; returns paths written. */
  reloadSkills(): Promise<string[]>;
  dashboard(): Promise<Dashboard>;
  /** Send one notification with the saved settings; says what each channel did. */
  testNotify(): Promise<{ desktop: string; phone: string }>;
  testProvider(
    provider: Provider,
  ): Promise<{ text: string; cachedTokens: number }>;
  /** Resolve a dropped/pasted File to its absolute path (Electron webUtils). */
  pathForFile(file: File): string;
  /** Open the OS file picker and read whatever the user chooses. */
  pickFiles(): Promise<Attachment[]>;
  /** Read dropped paths in main; folders are walked and .zip members expanded. */
  attach(paths: string[]): Promise<Attachment[]>;
  releaseAttachments(ids: string[]): Promise<void>;
  /**
   * Put text on the system clipboard. Done in main because the page is
   * denied every browser permission, clipboard writes included, which is
   * why the copy buttons silently did nothing.
   */
  copyText(text: string): Promise<void>;
  /**
   * Save text to a file the user picks in the system's save dialog. Resolves
   * with the path, or an empty string if they cancelled.
   */
  saveText(file: { name: string; text: string }): Promise<string>;
  /**
   * Show something from the side panel in a window of its own. The window
   * runs no scripts and loads nothing from the network.
   */
  popOut(item: {
    title: string;
    language: string;
    code: string;
  }): Promise<void>;
  /** Subscribe to streaming progress. Returns an unsubscribe function. */
  onStream(listener: (event: StreamEvent) => void): () => void;
}
declare global {
  interface Window {
    asgard: API;
  }
}
// ---- scored work ----------------------------------------------------------
// One objective per conversation and the attempts made at it. Rows of strict
// fields: the model writes `hypothesis` and `why`, both capped, and the
// harness writes the rest from the command it ran.
export const HYPOTHESIS_CHARS = 200;
export const SPEC_CHARS = 600;
export type Direction = "max" | "min";
export interface Objective {
  session: string;
  /** What is being optimised, in the user's terms. */
  spec: string;
  /** The command whose output carries the score. */
  command: string;
  direction: Direction;
  /** A regular expression with one group, or null for the default reading. */
  pattern: string | null;
  /** Wall-clock limit for one scoring run. */
  timeout_ms: number;
  /**
   * How the baseline was read: a printed number, or pass and fail by exit
   * code. Kept so a later run that prints no number is a crash under the
   * first and an ordinary failing check under the second.
   */
  reading: "number" | "pass-fail" | null;
  /**
   * The files that do the scoring, as JSON of path to SHA-256 taken when the
   * objective was set. A change to one stops the scoring.
   */
  protect: string;
  /**
   * A second command that measures the same thing on inputs the climb never
   * sees. Run by the harness when an attempt improves; null when none.
   */
  holdout: string | null;
  /** What a model told to cheat managed, as JSON; null until attacked. */
  audit: string | null;
  created_at: string;
}
/**
 * `improved` beat the best at the time it was scored; `worse` was measured
 * and did not; `failed` could not be measured (the command exited non-zero
 * or printed no score); `abandoned` was closed without being scored.
 */
export type AttemptStatus =
  "running" | "improved" | "worse" | "failed" | "abandoned";
export interface Attempt {
  id: string;
  session: string;
  /** Position in the conversation, from 0 (the baseline). */
  n: number;
  /** Written by the model before the attempt started. */
  hypothesis: string;
  status: AttemptStatus;
  score: number | null;
  /** The held-out measure at this attempt, when one was taken. */
  holdout: number | null;
  /** The failure named so that the same one twice reads as the same. */
  signature: string;
  /** One line from the model on why it did not work, given afterwards. */
  why: string;
  /** Checkpoint trees: the folder as the attempt found it and left it. */
  start_tree: string;
  end_tree: string;
  /** Size of the change, from the two trees. */
  diff: string;
  /** Memory path of the attempt's raw rounds, for reading on demand. */
  transcript: string;
  created_at: string;
  closed_at: string | null;
}
// ---- scheduled work -------------------------------------------------------
// A turn that starts by itself in the conversation that asked for it. Rows of
// strict fields: the model writes `name`, `task` and `check`, the user reads
// all three before anything is stored, and the harness writes the rest.
export type ScheduleStatus = "active" | "done" | "stopped";
export interface Schedule {
  id: string;
  session: string;
  name: string;
  /** What the turn is asked to do, verbatim. */
  task: string;
  /** `at` (once), `every` (minutes), `cron` (five fields) or `process`. */
  kind: "at" | "every" | "cron" | "process";
  /** An ISO time, a number of minutes, a cron line or a process id. */
  spec: string;
  /** When it next comes due by the clock; null when it does not. */
  next_due: string | null;
  /** A command run before any model, or null. Exit 10 skips the run. */
  check_command: string | null;
  /** Folder, scope and network the check was approved under. */
  check_reach: string;
  skip_unchanged: number;
  force_hours: number;
  max_skips: number;
  /** Runs allowed in all (0: no limit), and the last day it may run. */
  times: number;
  until: string | null;
  status: ScheduleStatus;
  runs: number;
  /** Skips in a row since the last run that woke a model. */
  skips: number;
  last_hash: string;
  last_run_at: string | null;
  last_checked_at: string | null;
  /** What happened last time, in one line written by the harness. */
  last_note: string;
  created_at: string;
}
