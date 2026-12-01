import {
  ADDED_ROLES,
  CREDENTIAL,
  DEFAULT_ROLES,
  DEFAULT_SETTINGS,
  KeyPresence,
  POOL_SLOTS,
  PoolSlot,
  RETIRED_ANTHROPIC_MODELS,
  RETIRED_DEFAULTS,
  RETIRED_KEYS,
  Role,
  Settings,
  SettingsSchema,
} from "../shared/types";
import { Store } from "./store";
/**
 * Credential slots. Mostly one per model provider, plus `brave`, which is a
 * search key rather than a model and has no provider, tier or role behind it.
 */
export type Credential =
  | (typeof CREDENTIAL)[keyof typeof CREDENTIAL]
  | "brave"
  | "browserbase"
  | PoolSlot;
export const CREDENTIALS = [
  "anthropic",
  "openai",
  "deepseek",
  "gemini",
  "brave",
  "browserbase",
  ...POOL_SLOTS,
] as const satisfies readonly Credential[];
export interface SecureStorage {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
  getSelectedStorageBackend?(): string;
}
export class SettingsStore {
  constructor(
    private store: Store,
    private secure: SecureStorage,
  ) {}
  available() {
    return (
      this.secure.isEncryptionAvailable() &&
      this.secure.getSelectedStorageBackend?.() !== "basic_text"
    );
  }
  get(): Settings {
    const row = this.store.db
      .prepare("SELECT value FROM settings WHERE key='config'")
      .get() as { value: string } | undefined;
    if (!row) return structuredClone(DEFAULT_SETTINGS);
    // A config written by an older build is missing the keys added since.
    // Merging defaults first keeps an upgrade from failing the strict schema,
    // and retires model ids this app itself shipped before they existed.
    const stored = JSON.parse(row.value) as Record<string, unknown>;
    for (const key of RETIRED_KEYS) delete stored[key];
    const merged = { ...structuredClone(DEFAULT_SETTINGS), ...stored };
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[])
      if (merged[key] === undefined || merged[key] === null)
        (merged as Record<string, unknown>)[key] = structuredClone(
          DEFAULT_SETTINGS[key],
        );
    // Execution shipped off until the home scope became the default, and the
    // migration that moved it forward was wrong. The reasoning was that a
    // config with no `executionScope` key predates the user being able to
    // choose, so its stored `false` must be the old default rather than a
    // decision. But in that build `false` was *both* the shipped default and
    // the only thing an opt-out could look like, so the two are
    // indistinguishable -- and the migration resolved the ambiguity by
    // turning code execution on, on the user's machine, without asking.
    //
    // A migration may fill in a key that was never written. It may not
    // reverse a stored value. Execution now moves forward only when the key
    // itself is absent, which is what "never configured" actually looks like.
    if (!("execution" in stored)) merged.execution = DEFAULT_SETTINGS.execution;
    if (
      typeof merged.anthropicModel === "string" &&
      RETIRED_ANTHROPIC_MODELS.includes(merged.anthropicModel)
    )
      merged.anthropicModel = DEFAULT_SETTINGS.anthropicModel;
    // An output ceiling of 8192 with thinking on is why answers came back
    // empty: reasoning consumed the budget. Values still equal to a retired
    // default are moved forward; anything the user chose is kept.
    for (const [name, olds] of Object.entries(RETIRED_DEFAULTS)) {
      const key = name as keyof Settings;
      const current = JSON.stringify(merged[key]);
      if (olds.some((old) => JSON.stringify(old) === current))
        (merged as Record<string, unknown>)[key] = structuredClone(
          DEFAULT_SETTINGS[key],
        );
    }
    // Roles shipped after this config was written are appended so the
    // delegate tool can offer them; the user's own roles are untouched.
    const roles = Array.isArray(merged.roles) ? (merged.roles as Role[]) : [];
    for (const role of DEFAULT_ROLES)
      if (
        roles.length < 12 &&
        ADDED_ROLES.includes(role.id) &&
        !roles.some((r) => r.id === role.id)
      )
        roles.push(structuredClone(role));
    merged.roles = roles;
    const parsed = SettingsSchema.safeParse(merged);
    if (parsed.success) return parsed.data;
    // A config this build cannot read is almost always one a *newer* build
    // wrote: it has keys or values that did not exist yet. That used to
    // surface as a raw schema error on every screen. Guessing is worse:
    // dropping an unknown key and saving would hand the newer build a config
    // with that key missing, which it fills from its default -- and for a
    // key like the execution scope the default is the permissive one. So an
    // older build says what it is looking at and stops.
    const unknown = parsed.error.issues.flatMap((i) =>
      i.code === "unrecognized_keys"
        ? i.keys.map((k) => [...i.path, k].join("."))
        : i.code === "invalid_enum_value"
          ? [`${i.path.join(".")} = ${JSON.stringify(i.received)}`]
          : [],
    );
    if (unknown.length)
      throw new Error(
        `These settings were saved by a newer Asgard than the one that is running (it does not know: ${unknown.slice(0, 8).join(", ")}${unknown.length > 8 ? ", …" : ""}). Open the newer build. This one will not guess at settings it cannot read, and it has changed nothing.`,
      );
    throw parsed.error;
  }
  has(provider: Credential) {
    return !!this.store.db
      .prepare("SELECT key FROM settings WHERE key=?")
      .get("key:" + provider);
  }
  keys(): KeyPresence {
    return Object.fromEntries(
      CREDENTIALS.map((slot) => [slot, this.has(slot)]),
    ) as KeyPresence;
  }
  view() {
    return {
      values: this.get(),
      keys: this.keys(),
      secureStorage: this.available(),
    };
  }
  save(settings: Settings, keys: Partial<Record<Credential, string>>) {
    const value = SettingsSchema.parse(settings);
    const encrypted: Record<string, string> = {};
    for (const provider of CREDENTIALS) {
      const key = keys[provider];
      if (key === undefined || key === "") continue;
      if (!this.available())
        throw new Error(
          "OS secure storage is unavailable. Credentials were not saved.",
        );
      encrypted[provider] = this.secure
        .encryptString(key.trim())
        .toString("base64");
    }
    this.store.db.transaction(() => {
      this.store.db
        .prepare("INSERT OR REPLACE INTO settings VALUES('config',?)")
        .run(JSON.stringify(value));
      for (const [p, v] of Object.entries(encrypted))
        this.store.db
          .prepare("INSERT OR REPLACE INTO settings VALUES(?,?)")
          .run("key:" + p, v);
    })();
  }
  forget(provider: Credential) {
    this.store.db
      .prepare("DELETE FROM settings WHERE key=?")
      .run("key:" + provider);
  }
  key(provider: Credential) {
    if (!this.available())
      throw new Error("Unlock OS secure storage before using a provider.");
    const row = this.store.db
      .prepare("SELECT value FROM settings WHERE key=?")
      .get("key:" + provider) as { value: string } | undefined;
    if (!row) throw new Error("Enter the provider API key in Settings first.");
    return this.secure.decryptString(Buffer.from(row.value, "base64"));
  }
}
