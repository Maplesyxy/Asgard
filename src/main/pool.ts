import { PoolSlot, Tier } from "../shared/types";
/**
 * The free pool: several providers' free tiers behind one provider name.
 *
 * A request names a strength (the tier's floor in Settings), not a model. It
 * is served by the strongest pooled model that has capacity, fails over to
 * the next when one is rate limited or down, and stays on the model a
 * conversation started with while that model is healthy. It is never served
 * below its floor: when nothing at that strength is available the call fails
 * and says so, because a weaker model quietly answering in place of the one
 * asked for is a wrong answer nobody can see.
 *
 * One key per provider, from the user's own account. The pool spreads work
 * across providers; it does not stack accounts at one provider to get round
 * that provider's own limit, which several of them forbid in their terms.
 *
 * Everything here is pure bookkeeping -- the catalog, the usage windows and
 * the choice of candidate. The HTTP call is the OpenAI-compatible transport
 * in providers.ts, which asks this for candidates and reports back.
 *
 * The routing rules (tiers by score, no silent downgrade, rank by score then
 * headroom, sticky sessions, cooldown on 429, backoff on other errors) and
 * the catalog's starting numbers follow provenance-core
 * (github.com/prominence-chan/provenance-core, MIT), checked there against
 * each provider's public pages on 2026-11-23. Free lineups change weekly:
 * treat `POOL_CATALOG` as data to keep current, not as a constant.
 */
export interface PoolModel {
  /** The id the provider expects in the request. */
  model: string;
  /** Strength prior, 0-100. Floors in Settings are compared against it. */
  score: number;
  /** Context window in tokens. */
  context: number;
  /** Requests per minute / per day on the free tier, where published. */
  rpm?: number;
  rpd?: number;
}
export interface PoolProvider {
  id: string;
  name: string;
  baseUrl: string;
  /** Where the key lives. `null` is a keyless (anonymous) endpoint. */
  slot: PoolSlot | "gemini" | null;
  /** Where a person gets the key. Shown in Settings. */
  keyPage: string;
  /** Limits shared by every model of the provider, per account. */
  rpm?: number;
  rph?: number;
  rpd?: number;
  /** One line for Settings: what the free tier is and what to watch for. */
  note: string;
  models: PoolModel[];
}
export const POOL_CATALOG: PoolProvider[] = [
  {
    id: "google",
    name: "Google AI Studio",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    slot: "gemini",
    keyPage: "https://aistudio.google.com/apikey",
    note: "Flash-class models only on the free tier. Uses the Gemini key above. A key on a billed project is charged, not free.",
    models: [
      {
        model: "gemini-3.8-flash",
        score: 86,
        context: 1000000,
        rpm: 10,
        rpd: 250,
      },
      {
        model: "gemini-3.7-flash",
        score: 84,
        context: 1000000,
        rpm: 10,
        rpd: 250,
      },
      {
        model: "gemini-3.5-flash",
        score: 82,
        context: 1000000,
        rpm: 10,
        rpd: 250,
      },
      {
        model: "gemini-3.5-flash-lite",
        score: 70,
        context: 1000000,
        rpm: 15,
        rpd: 1000,
      },
      {
        model: "gemma-4-31b-it",
        score: 66,
        context: 262144,
        rpm: 30,
        rpd: 14400,
      },
    ],
  },
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    slot: "groq",
    keyPage: "https://console.groq.com/keys",
    note: "30 requests a minute and 1,000 a day per model. Its terms allow one free account per person.",
    models: [
      {
        model: "openai/gpt-oss-120b",
        score: 80,
        context: 131072,
        rpm: 30,
        rpd: 1000,
      },
      {
        model: "qwen/qwen3.8-27b",
        score: 76,
        context: 131072,
        rpm: 30,
        rpd: 1000,
      },
      {
        model: "openai/gpt-oss-20b",
        score: 66,
        context: 131072,
        rpm: 30,
        rpd: 1000,
      },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    slot: "openrouter",
    keyPage: "https://openrouter.ai/keys",
    rpm: 20,
    rpd: 50,
    note: "50 requests a day across all of its free models. Its terms allow one account per person.",
    models: [
      {
        model: "nvidia/nemotron-3-ultra-550b-a55b:free",
        score: 84,
        context: 1000000,
      },
      {
        model: "nvidia/nemotron-3.5-super-vl:free",
        score: 76,
        context: 1000000,
      },
      {
        model: "baidu/ernie-5.5-flash-preview:free",
        score: 72,
        context: 1024000,
      },
      { model: "google/gemma-4-31b-it:free", score: 68, context: 262144 },
      {
        model: "nvidia/nemotron-3.5-lightning:free",
        score: 64,
        context: 1000000,
      },
    ],
  },
  {
    id: "nvidia",
    name: "NVIDIA API catalog",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    slot: "nvidia",
    keyPage: "https://build.nvidia.com/settings/api-keys",
    note: "Models with a free endpoint. Limits are per account and not published; 30 a minute is assumed.",
    models: [
      {
        model: "moonshotai/kimi-k3.1-pro",
        score: 84,
        context: 1048576,
        rpm: 30,
      },
      {
        model: "nvidia/nemotron-3-ultra-550b-a55b",
        score: 82,
        context: 1000000,
        rpm: 30,
      },
      {
        model: "mistralai/mistral-large-4-1t-a52b",
        score: 78,
        context: 131072,
        rpm: 30,
      },
      {
        model: "minimaxai/minimax-m3.1-flash",
        score: 66,
        context: 131072,
        rpm: 30,
      },
    ],
  },
  {
    id: "sambanova",
    name: "SambaNova",
    baseUrl: "https://api.sambanova.ai/v1",
    slot: "sambanova",
    keyPage: "https://cloud.sambanova.ai/apis",
    note: "20 requests a day per model on the free tier.",
    models: [
      { model: "gpt-oss-120b", score: 82, context: 131072, rpm: 20, rpd: 20 },
      { model: "gemma-4-31B-it", score: 66, context: 131072, rpm: 20, rpd: 20 },
    ],
  },
  {
    id: "cohere",
    name: "Cohere",
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    slot: "cohere",
    keyPage: "https://dashboard.cohere.com/api-keys",
    note: "A trial key: about 33 requests a day, not for production use. Its terms allow one trial account per person.",
    models: [
      {
        model: "command-a-plus-05-2026",
        score: 74,
        context: 128000,
        rpm: 20,
        rpd: 33,
      },
    ],
  },
  {
    id: "zai",
    name: "Z.ai",
    baseUrl: "https://api.z.ai/api/paas/v4",
    slot: "zai",
    keyPage: "https://z.ai/manage-apikey/apikey-list",
    note: "The Flash model is free; the others are billed.",
    models: [{ model: "glm-4.7-flash", score: 70, context: 200000, rpm: 10 }],
  },
  {
    id: "requesty",
    name: "Requesty",
    baseUrl: "https://router.requesty.ai/v1",
    slot: "requesty",
    keyPage: "https://app.requesty.ai/api-keys",
    rpm: 15,
    rpd: 180,
    note: "200 requests a day across its free models, per organisation.",
    models: [
      {
        model: "nvidia/nemotron-3-ultra-550b-a55b",
        score: 82,
        context: 1048576,
      },
      { model: "google/gemma-4-31b-it", score: 66, context: 262144 },
    ],
  },
  {
    id: "kilo",
    name: "Kilo gateway (no key)",
    baseUrl: "https://ai-gateway.kilo.ai/api/v1",
    slot: null,
    keyPage: "",
    rph: 200,
    note: "Anonymous: 200 requests an hour per network address across its free models. Off unless switched on.",
    models: [
      {
        model: "nvidia/nemotron-3-ultra-550b-a55b:free",
        score: 84,
        context: 1000000,
        rpm: 10,
      },
      {
        model: "nvidia/nemotron-3.5-super-vl:free",
        score: 76,
        context: 1000000,
        rpm: 10,
      },
      {
        model: "baidu/ernie-5.5-flash-preview:free",
        score: 72,
        context: 1024000,
        rpm: 10,
      },
    ],
  },
];
export interface PoolCandidate {
  provider: PoolProvider;
  model: PoolModel;
  /** `<provider id>/<model>`: what the call log and the sticky map record. */
  key: string;
}
/** What the transport learned from one attempt. */
export type PoolOutcome =
  | { ok: true }
  | { ok: false; status: number; retryAfter?: number; empty?: boolean };
interface Window {
  minute: number[];
  hour: number[];
  day: string;
  today: number;
}
const MINUTE = 60_000,
  HOUR = 3_600_000;
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
/** Raised when nothing at the asked strength can take the request. */
export class PoolExhausted extends Error {}
export class Pool {
  private windows = new Map<string, Window>();
  /** Provider id or model key -> the time it may be tried again. */
  private resting = new Map<string, number>();
  /** Model key -> consecutive failures, for the exponential backoff. */
  private failures = new Map<string, number>();
  /** Provider id -> why its key was set aside (until the key changes). */
  private rejected = new Map<string, string>();
  /** Conversation -> the model key it is being served by. */
  private sticky = new Map<string, string>();
  constructor(
    private catalog: PoolProvider[] = POOL_CATALOG,
    private now: () => number = Date.now,
  ) {}
  private window(key: string) {
    const t = this.now();
    let w = this.windows.get(key);
    if (!w) {
      w = { minute: [], hour: [], day: dayOf(t), today: 0 };
      this.windows.set(key, w);
    }
    w.minute = w.minute.filter((x) => t - x < MINUTE);
    w.hour = w.hour.filter((x) => t - x < HOUR);
    if (w.day !== dayOf(t)) {
      w.day = dayOf(t);
      w.today = 0;
    }
    return w;
  }
  /**
   * Share of the tightest limit still unused, 0 to 1. Zero means the next
   * request would pass a published cap, so the model is skipped rather than
   * sent to collect a 429.
   */
  private headroom(key: string, rpm?: number, rph?: number, rpd?: number) {
    const w = this.window(key);
    const left = [
      rpm ? 1 - w.minute.length / rpm : 1,
      rph ? 1 - w.hour.length / rph : 1,
      rpd ? 1 - w.today / rpd : 1,
    ];
    return Math.max(0, Math.min(...left));
  }
  private rested(key: string) {
    return (this.resting.get(key) ?? 0) <= this.now();
  }
  /** Providers the pool may call right now: a key (or none needed), not set aside. */
  usable(has: (slot: PoolSlot | "gemini") => boolean, anonymous: boolean) {
    return this.catalog.filter(
      (p) =>
        (p.slot === null ? anonymous : has(p.slot)) && !this.rejected.has(p.id),
    );
  }
  /**
   * Who could serve this request, best first.
   *
   * `floor` is the lowest score allowed; nothing under it is ever returned.
   * `chars` is the request's size: a model whose window it would not fit is
   * left out rather than sent a request it must reject. `pinned` names one
   * model (`provider/model`) and bypasses the floor, because naming a model
   * is the user choosing it. The conversation's current model goes first
   * while it is still a candidate, which keeps a provider's prefix cache warm
   * and the voice of a conversation steady.
   */
  candidates(opts: {
    floor: number;
    chars: number;
    has: (slot: PoolSlot | "gemini") => boolean;
    anonymous: boolean;
    session?: string;
    pinned?: string;
  }): PoolCandidate[] {
    const out: (PoolCandidate & { room: number })[] = [];
    for (const provider of this.usable(opts.has, opts.anonymous)) {
      if (!this.rested(provider.id)) continue;
      const shared = this.headroom(
        provider.id,
        provider.rpm,
        provider.rph,
        provider.rpd,
      );
      if (shared <= 0) continue;
      for (const model of provider.models) {
        const key = provider.id + "/" + model.model;
        if (opts.pinned ? key !== opts.pinned : model.score < opts.floor)
          continue;
        // Four characters a token, with a fifth held back for the reply.
        if (opts.chars / 4 > model.context * 0.8) continue;
        if (!this.rested(key)) continue;
        const own = this.headroom(key, model.rpm, undefined, model.rpd);
        if (own <= 0) continue;
        out.push({ provider, model, key, room: Math.min(shared, own) });
      }
    }
    const held = opts.session ? this.sticky.get(opts.session) : undefined;
    return out
      .sort(
        (a, b) =>
          Number(b.key === held) - Number(a.key === held) ||
          b.model.score - a.model.score ||
          b.room - a.room,
      )
      .map(({ room: _room, ...c }) => c);
  }
  /**
   * Record one attempt. A success counts against the windows and pins the
   * conversation to that model. A failure decides who rests and for how long:
   *
   * - 429 (rate limit) and 402 (out of credit) are the account's, so the
   *   whole provider rests -- for the time it asked for, else a minute; an
   *   hour for 402, where waiting a minute changes nothing.
   * - 401 and 403 mean the key itself is refused. It is set aside until the
   *   key is replaced, rather than retried on every request.
   * - 404 means the model id is gone from the provider's lineup: an hour.
   * - Anything else is the model's bad moment: thirty seconds, doubling to
   *   an hour while it keeps failing. An empty reply counts -- a 200 with
   *   nothing in it is a failure that happens to have a success code.
   */
  report(c: PoolCandidate, outcome: PoolOutcome, session?: string) {
    const t = this.now();
    for (const key of [c.provider.id, c.key]) {
      const w = this.window(key);
      w.minute.push(t);
      w.hour.push(t);
      w.today++;
    }
    if (outcome.ok) {
      this.failures.delete(c.key);
      if (session) {
        // Bounded: a long-running app would otherwise remember every chat.
        if (this.sticky.size > 500)
          this.sticky.delete(this.sticky.keys().next().value as string);
        this.sticky.set(session, c.key);
      }
      return;
    }
    if (session && this.sticky.get(session) === c.key)
      this.sticky.delete(session);
    const { status } = outcome;
    if (status === 429 || status === 402)
      this.resting.set(
        c.provider.id,
        t +
          (status === 402
            ? HOUR
            : Math.min(HOUR, Math.max(1, outcome.retryAfter ?? 60) * 1000)),
      );
    else if (status === 401 || status === 403)
      this.rejected.set(
        c.provider.id,
        `${c.provider.name} refused the key (HTTP ${status}).`,
      );
    else if (status === 404) this.resting.set(c.key, t + HOUR);
    else {
      const n = (this.failures.get(c.key) ?? 0) + 1;
      this.failures.set(c.key, n);
      this.resting.set(c.key, t + Math.min(HOUR, 30_000 * 2 ** (n - 1)));
    }
  }
  /** A replaced key gets a fresh start. */
  keyChanged(providerId: string) {
    this.rejected.delete(providerId);
    this.resting.delete(providerId);
  }
  /** For Settings: each provider, whether it can be used, and why not. */
  status(has: (slot: PoolSlot | "gemini") => boolean, anonymous: boolean) {
    return this.catalog.map((p) => ({
      id: p.id,
      name: p.name,
      slot: p.slot,
      keyPage: p.keyPage,
      note: p.note,
      models: p.models.map((m) => ({ model: m.model, score: m.score })),
      state: this.rejected.has(p.id)
        ? ("rejected" as const)
        : p.slot === null
          ? anonymous
            ? ("ready" as const)
            : ("off" as const)
          : has(p.slot)
            ? this.rested(p.id)
              ? ("ready" as const)
              : ("resting" as const)
            : ("no-key" as const),
      reason: this.rejected.get(p.id) ?? "",
    }));
  }
}
/** The floor a request is held to: its tier's, from Settings. */
export function poolFloor(
  floors: { deep: number; quick: number; worker: number },
  tier: Tier = "deep",
) {
  return floors[tier];
}
/**
 * What to tell the user when nothing could serve. Names the cause that would
 * actually change the outcome: no keys at all, nothing strong enough, or
 * everything at that strength resting.
 */
export function exhaustedMessage(
  pool: Pool,
  floor: number,
  tried: number,
  has: (slot: PoolSlot | "gemini") => boolean,
  anonymous: boolean,
  catalog: PoolProvider[] = POOL_CATALOG,
) {
  const usable = pool.usable(has, anonymous);
  if (!usable.length)
    return "The free pool has no usable provider. Add at least one pooled provider's key in Settings.";
  const strong = usable
    .flatMap((p) => p.models)
    .filter((m) => m.score >= floor);
  if (!strong.length) {
    const missing = catalog
      .filter(
        (p) => !usable.includes(p) && p.models.some((m) => m.score >= floor),
      )
      .map((p) => p.name);
    return `No pooled model you have a key for reaches the strength this turn asks for (${floor}). ${missing.length ? "Adding a key for " + missing.slice(0, 3).join(" or ") + " would. " : ""}It was not sent to a weaker model.`;
  }
  return `The free pool has no capacity at this strength right now (${tried ? `${tried} model${tried === 1 ? "" : "s"} tried` : "every model is resting or at its daily cap"}). It was not sent to a weaker model; try again shortly or pick another provider.`;
}
