import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import {
  CREDENTIAL,
  PROVIDER_LABEL,
  Provider,
  Settings,
  Tier,
} from "../shared/types";
import { SettingsStore } from "./settings";
import {
  Pool,
  PoolCandidate,
  PoolExhausted,
  exhaustedMessage,
  poolFloor,
} from "./pool";
/**
 * Three attempts, five minutes each. A deep answer legitimately runs past
 * three minutes -- one in this project's own history took 183s and succeeded
 * -- so the ceiling cannot be tight, but ten minutes per attempt meant a hung
 * request burned the turn before anything could retry it.
 */
export const RETRIES = 2;
export const ATTEMPT_TIMEOUT = 300000;
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}
/**
 * A non-text attachment carried on exactly one request. Transports translate it
 * into the provider's own content-block shape; it is never part of the stored
 * transcript and is never replayed on later turns.
 */
export interface MediaPart {
  kind: "image" | "pdf";
  mediaType: string;
  data: string;
  label: string;
}
/** A provider-neutral message. `media` is expanded by the transport. */
export interface WireMessage {
  role: string;
  content: any;
  media?: MediaPart[];
  /** Set once this message's tool results have been reduced to a pointer. */
  cleared?: boolean;
  /**
   * Put a cache breakpoint at the end of this message. It belongs on the last
   * block that stays byte-identical across requests -- the end of the settled
   * conversation -- never on anything regenerated per turn.
   */
  cache?: boolean;
  [key: string]: unknown;
}
export type Delta = { type: "text" | "thinking"; text: string };
export interface ModelRequest {
  provider: Provider;
  /** Which Claude model to use. Ignored by the other providers. */
  tier?: Tier;
  /** Exact model id, overriding the tier or the provider default. */
  model?: string;
  /** Reasoning effort for this one call, overriding the setting. */
  effort?: Settings["effort"];
  /** `none` forbids tool use for this call while the tool list stays declared. */
  toolChoice?: { type: "none" };
  /**
   * Set only where the payload has already been filtered for a recipient that
   * may not see private memory: private context entries stripped, sealed
   * replies replaced by WITHHELD. `Engine.call` refuses an untrusted
   * recipient on a turn handling private memory unless this says the
   * filtering was done deliberately, so a new call path fails closed rather
   * than inheriting a boundary nobody applied to it.
   */
  sanitized?: boolean;
  system: string;
  messages: WireMessage[];
  tools?: ToolDefinition[];
  maxTokens: number;
  thinking?: boolean;
  purpose: string;
  /**
   * The conversation this call belongs to. Only the free pool reads it: a
   * conversation stays on the pooled model it started with while that model
   * is healthy.
   */
  session?: string;
  /** Called with incremental output. Its presence turns on streaming. */
  onDelta?: (d: Delta) => void;
  signal?: AbortSignal;
}
export interface ModelReply {
  text: string;
  toolCalls: { id: string; name: string; input: unknown }[];
  wire: any;
  input: number;
  cached: number;
  cacheWrite: number;
  output: number;
  model: string;
  truncated?: boolean;
  /**
   * Set when the provider's safety classifier declined the request
   * (`stop_reason: "refusal"` on Fable 5.1 and Opus 5). The reply's text is a
   * notice saying so; callers must not retry, escalate or raise the budget.
   */
  refused?: string;
  /** The classifier's `stop_details.category` when `refused` is set. */
  refusalCategory?: string;
  /**
   * Provider thinking / reasoning text for this reply. Held in memory so the
   * interface can show it; never written to SQLite and never sent back to a
   * provider. See AGENTS.md ("Never persist provider thinking blocks").
   */
  reasoning?: string;
}
export interface Transport {
  complete(req: ModelRequest): Promise<ModelReply>;
}
/** 408/409/429 and anything 5xx are worth another attempt; 4xx is not. */
export const retryable = (status: number) =>
  status === 408 || status === 409 || status === 429 || status >= 500;
/**
 * What a failed call was aimed at and how it failed, said beside the generic
 * sentence so the banner names something the user can check. Built only from
 * what this app already holds or decides: the provider's label, the model id
 * and endpoint host from Settings, the HTTP status and a system error code.
 * Never the provider's error body, the endpoint's path or query, or a key.
 */
export interface FailureDetail {
  label?: string;
  model?: string;
  /** Host (and port) of the configured endpoint. */
  host?: string;
  /** A system error code such as ENOTFOUND, or "timeout". */
  cause?: string;
}
/** Host of a configured endpoint: no path, query or userinfo. */
export function endpointHost(baseURL: string | undefined) {
  try {
    return new URL(baseURL ?? "").host;
  } catch {
    return "";
  }
}
const CODE = /^[A-Z][A-Z0-9_]{2,39}$/;
/**
 * Why no response arrived: "timeout", or the system error code found on the
 * error's cause chain (ENOTFOUND, ECONNREFUSED, a TLS code). A code is a fixed
 * identifier; messages are never read, because they can quote the request.
 */
export function failureCause(e: unknown): string | undefined {
  if (
    e instanceof Anthropic.APIConnectionTimeoutError ||
    e instanceof OpenAI.APIConnectionTimeoutError
  )
    return "timeout";
  let at: any = e;
  for (let depth = 0; at && typeof at === "object" && depth < 5; depth++) {
    if (typeof at.code === "string" && CODE.test(at.code)) return at.code;
    at = at.cause;
  }
  return undefined;
}
const plain = (v: string | undefined) =>
  (v ?? "").replace(/[^\x20-\x7e]/g, "").slice(0, 80);
function failureSuffix(status: number, d: FailureDetail) {
  const label = plain(d.label);
  const model = plain(d.model);
  const host = plain(d.host);
  const target = [
    label,
    model ? `model ${model}` : "",
    host ? `at ${host}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const cause = plain(d.cause);
  const how = status
    ? `HTTP ${status}`
    : cause === "timeout"
      ? "timed out with no response"
      : cause
        ? `no response (${cause})`
        : "no response";
  return ` ${target ? target + ": " : ""}${how}.`;
}
export class ProviderError extends Error {
  readonly retryable: boolean;
  constructor(
    public status: number,
    readonly detail?: FailureDetail,
  ) {
    super(
      (status === 401 || status === 403
        ? "Provider rejected the credentials. Check Settings."
        : status === 404
          ? "Configured model or endpoint was not found. Check Settings."
          : status === 429
            ? "Provider rate limit reached. Try again shortly."
            : "Provider request failed. Check the endpoint, model and connection.") +
        (detail ? failureSuffix(status, detail) : ""),
    );
    this.retryable = retryable(status);
  }
}
export class Stopped extends Error {
  constructor() {
    super("Stopped.");
  }
}
/** Model id and endpoint for the three OpenAI-compatible providers. */
export function openAICompatible(
  provider: "chatgpt" | "gemini" | "deepseek",
  s: Settings,
): { model: string; baseURL: string; label: string } {
  const table = {
    chatgpt: { model: s.openaiModel, baseURL: s.openaiBaseUrl },
    gemini: { model: s.geminiModel, baseURL: s.geminiBaseUrl },
    deepseek: { model: s.deepseekModel, baseURL: s.deepseekBaseUrl },
  } as const;
  return { ...table[provider], label: PROVIDER_LABEL[provider] };
}
/** The configured model id for a provider and, for Claude, a tier. */
export function modelFor(provider: Provider, s: Settings, tier: Tier = "deep") {
  // The pool has no one model: it is named by what it is until a call
  // reports which pooled model actually served.
  if (provider === "pool") return "pool";
  if (provider !== "claude") return openAICompatible(provider, s).model;
  return tier === "quick"
    ? s.anthropicQuickModel
    : tier === "worker"
      ? s.anthropicWorkerModel
      : s.anthropicModel;
}
/** The pool only lists free endpoints, so its calls are counted at zero. */
const FREE = { input: 0, cached: 0, cacheWrite: 0, output: 0 };
/** One pooled attempt may wait this long before the next model is tried. */
export const POOL_ATTEMPT_TIMEOUT = 120000;
export function priceFor(provider: Provider, s: Settings, tier: Tier = "deep") {
  if (provider === "claude")
    return tier === "quick"
      ? s.anthropicQuickPrice
      : tier === "worker"
        ? s.anthropicWorkerPrice
        : s.anthropicPrice;
  if (provider === "pool") return FREE;
  return provider === "chatgpt"
    ? s.openaiPrice
    : provider === "gemini"
      ? s.geminiPrice
      : s.deepseekPrice;
}
/**
 * Price table for an explicit model id: a Claude model is matched back to the
 * tier it belongs to, so a role running on Haiku is never billed at Opus rates.
 */
export function priceForModel(provider: Provider, s: Settings, model: string) {
  if (provider !== "claude" || !model) return priceFor(provider, s);
  const tier: Tier =
    model === s.anthropicQuickModel
      ? "quick"
      : model === s.anthropicModel
        ? "deep"
        : "worker";
  return priceFor(provider, s, tier);
}
/**
 * Haiku 4.5 predates adaptive thinking and rejects `output_config.effort`, so
 * the worker tier sends neither. Sending them would 400 the whole sub-task.
 */
/**
 * Beta features every Claude request opts into. Thinking-binding controls
 * make a prefix mismatch drop the block instead of failing the request.
 */
export const BETAS = ["thinking-binding-controls-2026-08-01"];
/** Continuations of a paused turn before giving up on it. */
const PAUSE_HOPS = 5;
const takesAdaptiveThinking = (model: string) => !/haiku/i.test(model);
const dataUrl = (m: MediaPart) => `data:${m.mediaType};base64,${m.data}`;
/**
 * Mark the end of a message as a cache breakpoint by attaching cache_control
 * to its final content block, promoting a plain string to a block first.
 */
function withBreakpoint(m: Record<string, any>) {
  const blocks =
    typeof m.content === "string"
      ? [{ type: "text", text: m.content }]
      : [...(m.content ?? [])];
  if (!blocks.length) return m;
  blocks[blocks.length - 1] = {
    ...blocks[blocks.length - 1],
    cache_control: { type: "ephemeral" },
  };
  return { ...m, content: blocks };
}
/** Expand `media` into Anthropic image/document blocks ahead of the text. */
export function anthropicMessages(messages: WireMessage[]) {
  // `cleared` is the engine's own note that a message's results were reduced
  // to pointers. It is not part of any provider's message, and Anthropic
  // refuses a request that carries a field it does not know: every Claude
  // turn long enough to clear a result failed with a 400 until this was
  // dropped here (found by the first long live turn, 2026-12-02).
  return messages.map(({ media, cache, cleared: _cleared, ...m }) => {
    const mark = (x: Record<string, any>) => (cache ? withBreakpoint(x) : x);
    if (!media?.length) return mark(m);
    const blocks: any[] = media.map((part) =>
      part.kind === "image"
        ? {
            type: "image",
            source: {
              type: "base64",
              media_type: part.mediaType,
              data: part.data,
            },
          }
        : {
            type: "document",
            title: part.label.slice(0, 200),
            source: {
              type: "base64",
              media_type: "application/pdf",
              data: part.data,
            },
          },
    );
    return mark({
      ...m,
      content: [
        ...blocks,
        ...(typeof m.content === "string"
          ? [{ type: "text", text: m.content }]
          : (m.content ?? [])),
      ],
    });
  });
}
/**
 * Expand `media` into OpenAI-compatible content parts. Only ChatGPT accepts
 * PDF file parts; on the other OpenAI-compatible endpoints a PDF is named in
 * the text instead of being dropped silently.
 */
export function openAIMessages(messages: WireMessage[], provider: Provider) {
  // The OpenAI-compatible endpoints cache automatically; the breakpoint flag
  // is Anthropic-only and is simply dropped here.
  return messages.map(({ media, cache: _cache, cleared: _cleared, ...m }) => {
    if (!media?.length) return m;
    const parts: any[] = [];
    const notes: string[] = [];
    for (const part of media) {
      if (part.kind === "image")
        parts.push({ type: "image_url", image_url: { url: dataUrl(part) } });
      else if (provider === "chatgpt")
        parts.push({
          type: "file",
          file: {
            filename: part.label.slice(0, 200),
            file_data: dataUrl(part),
          },
        });
      else
        notes.push(
          `[PDF attachment "${part.label}" cannot be read by ${PROVIDER_LABEL[provider]}. Ask the user to switch to Claude.]`,
        );
    }
    const text = [
      ...(typeof m.content === "string" && m.content ? [m.content] : []),
      ...notes,
    ].join("\n");
    return {
      ...m,
      content: [...parts, ...(text ? [{ type: "text", text }] : [])],
    };
  });
}
export class Clients implements Transport {
  constructor(
    private settings: SettingsStore,
    private fetcher?: typeof fetch,
    /** Usage windows, cooldowns and sticky sessions of the free pool. */
    readonly pool = new Pool(),
  ) {}
  async complete(r: ModelRequest): Promise<ModelReply> {
    const s = this.settings.get();
    try {
      if (r.provider === "claude") return await this.anthropic(r, s);
      if (r.provider === "pool") return await this.pooled(r, s);
      return await this.openAI(r, s);
    } catch (e) {
      if (e instanceof ProviderError || e instanceof Stopped) throw e;
      if (r.signal?.aborted) throw new Stopped();
      // Said in full: "no capacity at this strength" is something the user
      // can act on, and a generic transport error is not.
      if (e instanceof PoolExhausted) throw e;
      if (
        e instanceof Error &&
        (e.message.startsWith("Enter ") || e.message.startsWith("Unlock "))
      )
        throw e;
      throw new ProviderError(
        e instanceof Anthropic.APIError || e instanceof OpenAI.APIError
          ? (e.status ?? 0)
          : 0,
        { ...this.target(r, s), cause: failureCause(e) },
      );
    }
  }
  /** What a call is aimed at, for the failure message. No key, no path. */
  private target(r: ModelRequest, s: Settings): FailureDetail {
    if (r.provider === "pool") return { label: PROVIDER_LABEL.pool };
    if (r.provider === "claude")
      return {
        label: PROVIDER_LABEL.claude,
        model: r.model?.trim() || modelFor("claude", s, r.tier),
        host: endpointHost(s.anthropicBaseUrl),
      };
    const cfg = openAICompatible(r.provider, s);
    return {
      label: cfg.label,
      model: r.model?.trim() || cfg.model,
      host: endpointHost(cfg.baseURL),
    };
  }
  /** Anthropic: the built-in reasoning layer. */
  private async anthropic(r: ModelRequest, s: Settings): Promise<ModelReply> {
    const client = new Anthropic({
      apiKey: this.settings.key("anthropic"),
      baseURL: s.anthropicBaseUrl,
      // The SDK retries 408/409/429/5xx with exponential backoff and honours
      // retry-after. Running at 0 meant one rate limit discarded a whole turn.
      maxRetries: RETRIES,
      fetch: this.fetcher,
      timeout: ATTEMPT_TIMEOUT,
    });
    const model = r.model?.trim() || modelFor("claude", s, r.tier);
    const modern = takesAdaptiveThinking(model);
    const params = {
      model,
      max_tokens: r.maxTokens,
      ...(r.toolChoice ? { tool_choice: r.toolChoice } : {}),
      system: [
        { type: "text", text: r.system, cache_control: { type: "ephemeral" } },
      ],
      messages: anthropicMessages(r.messages),
      ...(modern ? { output_config: { effort: r.effort ?? s.effort } } : {}),
      ...(r.tools
        ? {
            tools: r.tools.map((t, i) => ({
              ...t,
              ...(i === r.tools!.length - 1
                ? { cache_control: { type: "ephemeral" as const } }
                : {}),
            })),
          }
        : {}),
      // Adaptive thinking: Claude decides its own depth. `display:"summarized"`
      // is what makes the reasoning layer visible at all -- the default omits
      // it. Thinking off simply omits the parameter rather than disabling it.
      ...(r.thinking && modern
        ? {
            thinking: {
              type: "adaptive",
              display: "summarized",
              // Fable 5.1 binds a replayed thinking block to the exact prefix
              // that produced it. The tool loop edits that prefix in place
              // (stale tool results are cleared to pointers), so a replay can
              // mismatch; drop_block turns what would be a 400 on a newer
              // account into a dropped block for that turn.
              block_binding: { prefix_mismatch_behavior: "drop_block" },
            },
          }
        : {}),
    } as any;
    const options = {
      signal: r.signal,
      headers: {
        "anthropic-beta": BETAS.join(","),
      },
    };
    const send = async (p: any): Promise<Anthropic.Message> => {
      if (!r.onDelta) return client.messages.create(p, options);
      const stream = client.messages.stream(p, options);
      for await (const event of stream) {
        if (event.type !== "content_block_delta") continue;
        if (event.delta.type === "text_delta")
          r.onDelta({ type: "text", text: event.delta.text });
        else if (event.delta.type === "thinking_delta")
          r.onDelta({ type: "thinking", text: event.delta.thinking });
      }
      return stream.finalMessage();
    };
    let result = await send(params);
    // A long server-side turn can come back paused: the assistant
    // content so far is appended unchanged and the request resent. The pieces
    // are joined into one assistant message for replay and accounting.
    const pieces: any[][] = [result.content];
    const usages: any[] = [result.usage];
    for (
      let hop = 0;
      (result.stop_reason as string) === "pause_turn" && hop < PAUSE_HOPS;
      hop++
    ) {
      params.messages = [
        ...params.messages,
        { role: "assistant", content: result.content },
      ];
      result = await send(params);
      pieces.push(result.content);
      usages.push(result.usage);
    }
    result = { ...result, content: pieces.flat() } as Anthropic.Message;
    const sum = (key: string) =>
      usages.reduce((n, u) => n + (u?.[key] ?? 0), 0);
    const thinking = result.content
      .filter((b) => b.type === "thinking")
      .map((b) => (b as any).thinking as string)
      .filter((t) => typeof t === "string" && t.trim());
    const redacted = result.content.filter(
      (b) => b.type === "redacted_thinking",
    ).length;
    // Fable 5.1 and Opus 5 can decline a request outright: HTTP 200, no text,
    // stop_reason "refusal" and a stop_details category. Without this the
    // empty reply looks like a budget problem and the engine retries it with
    // three times the tokens, then escalates.
    const details = (result as any).stop_details as
      { category?: string | null; explanation?: string | null } | undefined;
    const refused =
      (result.stop_reason as string) === "refusal"
        ? [
            "Claude declined this request",
            details?.category ? ` (${details.category})` : "",
            ".",
            details?.explanation ? " " + details.explanation : "",
          ].join("")
        : undefined;
    const text =
      result.content
        .filter((b) => b.type === "text")
        .map((b) => (b as any).text)
        .join("\n") ||
      refused ||
      "";
    return {
      ...(refused
        ? {
            refused,
            ...(details?.category ? { refusalCategory: details.category } : {}),
          }
        : {}),
      reasoning:
        [
          ...thinking,
          ...(redacted
            ? [
                `[${redacted} reasoning block(s) were encrypted by the provider and cannot be displayed.]`,
              ]
            : []),
        ]
          .join("\n\n")
          .trim() || undefined,
      text,
      toolCalls: result.content
        .filter((b) => b.type === "tool_use")
        .map((b) => ({
          id: (b as any).id,
          name: (b as any).name,
          input: (b as any).input,
        })),
      // An assistant message must carry content, so a refusal that produced
      // none is replayed as its notice.
      wire: {
        role: "assistant",
        content: result.content.length
          ? result.content
          : [{ type: "text", text }],
      },
      model: result.model,
      input:
        sum("input_tokens") +
        sum("cache_read_input_tokens") +
        sum("cache_creation_input_tokens"),
      cached: sum("cache_read_input_tokens"),
      cacheWrite: sum("cache_creation_input_tokens"),
      output: sum("output_tokens"),
      truncated: result.stop_reason === "max_tokens",
    };
  }
  /**
   * The free pool: try the candidates in order until one answers.
   *
   * Each attempt is a single request with no SDK retries, because here the
   * retry *is* the next model. A failure is reported to the pool, which
   * decides who rests. Once any text has been streamed to the interface the
   * turn is committed to that model: failing over would print a second
   * answer after half of the first.
   */
  private async pooled(r: ModelRequest, s: Settings): Promise<ModelReply> {
    const has = (slot: Parameters<SettingsStore["has"]>[0]) =>
      this.settings.has(slot);
    const floor = poolFloor(s.poolFloor, r.tier);
    const pinned = r.model?.includes("/") ? r.model.trim() : undefined;
    const candidates = this.pool.candidates({
      floor,
      chars: r.system.length + JSON.stringify(r.messages).length,
      has,
      anonymous: s.poolAnonymous,
      session: r.session,
      pinned,
    });
    let tried = 0;
    for (const c of candidates) {
      if (r.signal?.aborted) throw new Stopped();
      tried++;
      let streamed = false;
      try {
        const reply = await this.openAI(
          {
            ...r,
            onDelta: r.onDelta
              ? (d) => {
                  streamed = true;
                  r.onDelta!(d);
                }
              : undefined,
          },
          s,
          this.poolTarget(c),
        );
        if (!reply.text.trim() && !reply.toolCalls.length) {
          this.pool.report(c, { ok: false, status: 0, empty: true }, r.session);
          continue;
        }
        this.pool.report(c, { ok: true }, r.session);
        return { ...reply, model: "pool:" + c.key };
      } catch (e) {
        if (r.signal?.aborted) throw new Stopped();
        const status = e instanceof OpenAI.APIError ? (e.status ?? 0) : 0;
        const after =
          e instanceof OpenAI.APIError
            ? Number((e.headers as any)?.get?.("retry-after") ?? NaN)
            : NaN;
        this.pool.report(
          c,
          {
            ok: false,
            status,
            ...(Number.isFinite(after) ? { retryAfter: after } : {}),
          },
          r.session,
        );
        if (streamed)
          throw new ProviderError(status, {
            label: c.provider.name,
            model: c.model.model,
            host: endpointHost(c.provider.baseUrl),
            cause: failureCause(e),
          });
      }
    }
    throw new PoolExhausted(
      pinned && !candidates.length
        ? `${pinned} is not available in the free pool right now (no key for it, it is resting, or the request does not fit its window).`
        : exhaustedMessage(this.pool, floor, tried, has, s.poolAnonymous),
    );
  }
  private poolTarget(c: PoolCandidate) {
    return {
      model: c.model.model,
      baseURL: c.provider.baseUrl,
      label: c.provider.name,
      // A keyless endpoint still needs a string for the SDK; nothing reads it.
      apiKey: c.provider.slot
        ? this.settings.key(c.provider.slot)
        : "anonymous",
      maxRetries: 0,
      timeout: POOL_ATTEMPT_TIMEOUT,
    };
  }
  /** ChatGPT, Gemini and DeepSeek all speak the OpenAI chat-completions API. */
  private async openAI(
    r: ModelRequest,
    s: Settings,
    /** A pooled endpoint, which carries its own address, key and model. */
    target?: {
      model: string;
      baseURL: string;
      label: string;
      apiKey: string;
      maxRetries: number;
      timeout: number;
    },
  ): Promise<ModelReply> {
    const provider = r.provider as "chatgpt" | "gemini" | "deepseek" | "pool";
    const cfg =
      target ??
      openAICompatible(provider as "chatgpt" | "gemini" | "deepseek", s);
    if (!target && r.model?.trim()) cfg.model = r.model.trim();
    if (!cfg.model)
      throw new Error(`Enter your ${cfg.label} model ID in Settings first.`);
    const client = new OpenAI({
      apiKey:
        target?.apiKey ??
        this.settings.key(
          CREDENTIAL[provider as "chatgpt" | "gemini" | "deepseek"],
        ),
      baseURL: cfg.baseURL,
      maxRetries: target?.maxRetries ?? RETRIES,
      fetch: this.fetcher,
      timeout: target?.timeout ?? ATTEMPT_TIMEOUT,
    });
    const tokenLimit =
      provider === "chatgpt"
        ? { max_completion_tokens: r.maxTokens }
        : { max_tokens: r.maxTokens };
    const params = {
      model: cfg.model,
      ...tokenLimit,
      messages: [
        { role: "system", content: r.system },
        ...openAIMessages(r.messages, provider),
      ],
      tools: r.tools?.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.input_schema,
        },
      })),
    } as any;
    let message: any,
      usage: any,
      finish: string | null | undefined,
      model = cfg.model;
    if (r.onDelta) {
      const stream = await client.chat.completions.create(
        { ...params, stream: true, stream_options: { include_usage: true } },
        { signal: r.signal },
      );
      let content = "",
        reasoning = "";
      const calls = new Map<
        number,
        { id: string; name: string; args: string }
      >();
      for await (const chunk of stream as any) {
        if (chunk.usage) usage = chunk.usage;
        if (chunk.model) model = chunk.model;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finish = choice.finish_reason;
        const d = choice.delta ?? {};
        if (typeof d.content === "string" && d.content) {
          content += d.content;
          r.onDelta({ type: "text", text: d.content });
        }
        const think = d.reasoning_content ?? d.reasoning;
        if (typeof think === "string" && think) {
          reasoning += think;
          r.onDelta({ type: "thinking", text: think });
        }
        for (const tc of d.tool_calls ?? []) {
          const slot = calls.get(tc.index) ?? { id: "", name: "", args: "" };
          if (tc.id) slot.id = tc.id;
          if (tc.function?.name) slot.name = tc.function.name;
          if (tc.function?.arguments) slot.args += tc.function.arguments;
          calls.set(tc.index, slot);
        }
      }
      message = {
        content,
        reasoning_content: reasoning || undefined,
        tool_calls: [...calls.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, c]) => ({
            id: c.id,
            type: "function",
            function: { name: c.name, arguments: c.args },
          })),
      };
      if (!message.tool_calls.length) delete message.tool_calls;
    } else {
      const result = await client.chat.completions.create(params, {
        signal: r.signal,
      });
      message = result.choices[0]?.message;
      if (!message) throw new ProviderError(502);
      usage = result.usage;
      finish = result.choices[0].finish_reason;
      model = result.model;
    }
    const reasoning = [message.reasoning_content, message.reasoning].find(
      (v) => typeof v === "string" && v.trim(),
    );
    return {
      reasoning: reasoning ? String(reasoning).trim() : undefined,
      text: message.content ?? "",
      toolCalls: (message.tool_calls ?? [])
        .filter((t: any) => t.type === "function")
        .map((t: any) => {
          let input: unknown;
          try {
            input = JSON.parse(t.function.arguments);
          } catch {
            input = null;
          }
          return { id: t.id, name: t.function.name, input };
        }),
      wire: {
        role: "assistant",
        content: message.content,
        tool_calls: message.tool_calls,
        ...(message.reasoning_content
          ? { reasoning_content: message.reasoning_content }
          : {}),
      },
      model,
      input: usage?.prompt_tokens ?? 0,
      cached:
        usage?.prompt_cache_hit_tokens ??
        usage?.prompt_tokens_details?.cached_tokens ??
        0,
      cacheWrite: 0,
      output: usage?.completion_tokens ?? 0,
      truncated: finish === "length",
    };
  }
}
export function estimateCost(
  r: ModelReply,
  provider: Provider,
  s: Settings,
  tier: Tier = "deep",
  model?: string,
) {
  const p = model
    ? priceForModel(provider, s, model)
    : priceFor(provider, s, tier);
  return (
    (Math.max(0, r.input - r.cached - r.cacheWrite) * p.input +
      r.cached * p.cached +
      r.cacheWrite * p.cacheWrite +
      r.output * p.output) /
    1e6
  );
}
