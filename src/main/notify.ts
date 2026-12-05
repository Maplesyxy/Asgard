import type { Settings } from "../shared/types";
/**
 * Notifications: a line on this Mac, and the same line on the user's other
 * devices through an ntfy topic they chose.
 *
 * The desktop half shows nothing the screen would not. The phone half is the
 * one place besides a provider call where text leaves the machine without a
 * question each time, so it is built to carry very little: the destination is
 * the user's own setting and never a model's, the text is cut short, a turn
 * that handled private memory sends a fixed line instead of its own, and an
 * approval prompt is announced by its kind, not by the command or the path in
 * it. Nothing here throws: a notification that could not be sent must not
 * fail the turn it was about.
 */
export type NotifyKind = "done" | "approval" | "best" | "asked" | "test";
export interface NotifyEvent {
  kind: NotifyKind;
  title: string;
  body: string;
  /** The turn handled private memory, or the chat is locked to Claude. */
  private?: boolean;
  session?: string;
}
export type NotifySettings = Pick<
  Settings,
  | "notifyDesktop"
  | "notifyPhone"
  | "notifyServer"
  | "notifyTopic"
  | "notifyDone"
  | "notifyApproval"
  | "notifyBest"
  | "notifyAway"
>;
export const NOTIFY_LIMITS = {
  title: 80,
  body: 200,
  /** Across every kind. A loop that notifies is a loop that gets muted. */
  perMinute: 10,
  /** Between two of the same kind. */
  gapMs: 3000,
  timeoutMs: 8000,
};
/** What a turn that handled private memory sends in place of its own text. */
export const PRIVATE_TITLE = "Asgard";
export const PRIVATE_LINE = "Something in Asgard is ready for you.";
/**
 * An ntfy topic is the whole of its own protection: anyone who knows it can
 * read what is sent to it. So it has to be long and unguessable, not a name.
 */
export function topicIssue(topic: string): string | null {
  if (!topic) return "No topic is set.";
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(topic))
    return "The topic must be 16 to 64 letters, digits, hyphens or underscores. Anyone who knows it can read what is sent to it, so use the generated one rather than a name.";
  return null;
}
/** Encrypted in transit, or this machine itself. */
export function serverIssue(server: string): string | null {
  let url: URL;
  try {
    url = new URL(server);
  } catch {
    return "The notification server is not a URL.";
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    return "The notification server must be https.";
  if (url.username || url.password || url.search || url.hash)
    return "The notification server is a plain address, with nothing after the path.";
  return null;
}
const cut = (s: string, n: number) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > n ? flat.slice(0, n - 1) + "…" : flat;
};
export type Delivered = { desktop: string; phone: string };
export class Notifier {
  private sent: number[] = [];
  private last = new Map<NotifyKind, number>();
  constructor(
    private settings: () => NotifySettings,
    private deps: {
      /** Show it on this machine. Absent where there is no desktop. */
      desktop?: (n: { title: string; body: string; session?: string }) => void;
      post: (
        url: string,
        init: {
          method: "POST";
          headers: Record<string, string>;
          body: string;
          signal: AbortSignal;
        },
      ) => Promise<{ ok: boolean; status: number }>;
      /** True when the user is not looking at the window. */
      away: () => boolean;
      now?: () => number;
    },
  ) {}
  /** Whether this kind is one the user asked to hear about. */
  private wanted(kind: NotifyKind, s: NotifySettings) {
    if (kind === "done") return s.notifyDone;
    if (kind === "approval") return s.notifyApproval;
    if (kind === "best") return s.notifyBest;
    // Asked for by name in the conversation, or the Settings test button.
    return true;
  }
  async send(e: NotifyEvent): Promise<Delivered> {
    const s = this.settings();
    const now = (this.deps.now ?? Date.now)();
    if (!this.wanted(e.kind, s)) return { desktop: "off", phone: "off" };
    // Someone looking at the window has already seen it. What they asked
    // for by name, and the test, are sent regardless.
    if (
      s.notifyAway &&
      (e.kind === "done" || e.kind === "approval" || e.kind === "best") &&
      !this.deps.away()
    )
      return { desktop: "here", phone: "here" };
    if (e.kind !== "test") {
      this.sent = this.sent.filter((t) => now - t < 60000);
      const since = now - (this.last.get(e.kind) ?? -Infinity);
      if (
        this.sent.length >= NOTIFY_LIMITS.perMinute ||
        since < NOTIFY_LIMITS.gapMs
      )
        return { desktop: "limited", phone: "limited" };
      this.sent.push(now);
      this.last.set(e.kind, now);
    }
    const title = e.private
      ? PRIVATE_TITLE
      : cut(e.title, NOTIFY_LIMITS.title) || "Asgard";
    const body = e.private ? PRIVATE_LINE : cut(e.body, NOTIFY_LIMITS.body);
    let desktop = "off";
    if (s.notifyDesktop) {
      if (!this.deps.desktop) desktop = "unavailable";
      else
        try {
          this.deps.desktop({ title, body, session: e.session });
          desktop = "shown";
        } catch {
          desktop = "unavailable";
        }
    }
    let phone = "off";
    if (s.notifyPhone) {
      const bad = topicIssue(s.notifyTopic) ?? serverIssue(s.notifyServer);
      if (bad) phone = "not set up: " + bad;
      else phone = await this.push(s, e.kind, title, body);
    }
    return { desktop, phone };
  }
  /**
   * One JSON publish to the server's root. JSON, not headers, so a title in
   * any script arrives as written.
   */
  private async push(
    s: NotifySettings,
    kind: NotifyKind,
    title: string,
    body: string,
  ) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), NOTIFY_LIMITS.timeoutMs);
    try {
      const r = await this.deps.post(s.notifyServer.replace(/\/+$/, "") + "/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: s.notifyTopic,
          title,
          message: body || title,
          priority: kind === "approval" ? 4 : 3,
          tags: ["asgard", kind],
        }),
        signal: abort.signal,
      });
      return r.ok ? "sent" : `failed: the server answered ${r.status}`;
    } catch {
      return "failed: the server could not be reached";
    } finally {
      clearTimeout(timer);
    }
  }
}
/** What an approval prompt is announced as. Its kind, never its contents. */
export function approvalLine(kind: string) {
  return kind === "run-command" || kind === "run-after-web"
    ? "A command is waiting for your yes or no."
    : kind === "restore-checkpoint"
      ? "A change to your files is waiting for your yes or no."
      : kind === "web-private"
        ? "A web request is waiting for your yes or no."
        : kind === "improve-run"
          ? "An improvement run is waiting for your yes or no."
          : "Something is waiting for your yes or no.";
}
