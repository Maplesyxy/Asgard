import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from "node:http";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { SendSchema } from "../shared/types";
import type { Engine } from "./engine";
import type { Store } from "./store";
/**
 * Asgard without a window: the same engine, store and credentials, driven
 * over a loopback HTTP port by another program on this machine.
 *
 * It exists so a second tool of the user's (a messaging agent, a script) can
 * use Asgard's memory tree, tiers and spend ledger instead of carrying its
 * own copies. It is still the Electron app -- the credentials are sealed with
 * the OS keychain through safeStorage, and nothing outside Electron can open
 * them -- started with `--headless`, with no window and no Dock icon.
 *
 * What keeps a local port from being a hole:
 *
 * - It listens on 127.0.0.1 only, and every request must carry the bearer
 *   token. The token is made per launch and handed to the parent on stdout,
 *   or supplied by the parent in ASGARD_TOKEN and then never printed.
 * - A request with an Origin header is refused, and the Host must be a
 *   loopback name. Between them that stops a web page in the user's browser
 *   from reaching the port, directly or through DNS rebinding: a page cannot
 *   send a request without an Origin, nor set the Host it likes.
 * - Nothing here can approve anything. Consent prompts need the window, and
 *   with no window the answer is no -- so a headless turn cannot run a
 *   command on the user's files, spend past a ceiling, or start an
 *   improvement run. Those stay decisions made at the keyboard.
 *
 * The shape (a health route that costs nothing, a ready line on stdout, exit
 * when the parent's pipe closes) follows how Provenance's app supervises its
 * router (github.com/prominence-chan/provenance, Apache-2.0).
 */
export const BODY_LIMIT = 1024 * 1024;
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
/** Fields a caller may set on a turn. Attachments are a window-only feature. */
const TurnSchema = SendSchema.omit({ attachmentIds: true, auto: true })
  .partial({ sessionId: true, route: true, highStakes: true, checks: true })
  .extend({ project: z.string().max(100).optional() })
  .strict();
function sameToken(given: string, expected: string) {
  const a = Buffer.from(given),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
function reply(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
  });
  res.end(text);
}
async function readJSON(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    // Stopped as the bytes arrive, not measured afterwards.
    if (size > BODY_LIMIT)
      throw Object.assign(new Error("Body too large."), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Body is not JSON."), { status: 400 });
  }
}
export function headlessServer(o: {
  engine: Engine;
  store: Store;
  token: string;
  version: string;
}): Server {
  const started = Date.now();
  return createServer((req, res) => {
    void (async () => {
      try {
        if (
          req.headers.origin !== undefined ||
          !LOOPBACK.test(req.headers.host ?? "")
        )
          return reply(res, 403, { error: "Loopback callers only." });
        const auth =
          /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
        if (!sameToken(auth, o.token))
          return reply(res, 401, { error: "Missing or wrong bearer token." });
        const path = (req.url ?? "").split("?")[0];
        if (req.method === "GET" && path === "/health")
          // Cheap on purpose: nothing is opened, fetched or billed, so a
          // parent can poll it to tell a live engine from a hung one.
          return reply(res, 200, {
            ok: true,
            service: "asgard",
            version: o.version,
            pid: process.pid,
            busy: o.engine.busy,
            uptimeS: Math.round((Date.now() - started) / 1000),
          });
        if (req.method === "POST" && path === "/v1/cancel") {
          o.engine.cancel();
          return reply(res, 200, { ok: true });
        }
        if (req.method === "POST" && path === "/v1/send") {
          const turn = TurnSchema.parse(await readJSON(req));
          // The engine runs one turn at a time. Said as 409 rather than
          // queued, so the caller decides whether to wait or drop it.
          if (o.engine.busy)
            return reply(res, 409, {
              error: "Asgard is busy with another turn.",
            });
          const sessionId =
            turn.sessionId ?? o.store.newSession(turn.project ?? "", false).id;
          const { project: _project, ...rest } = turn;
          const saved = await o.engine.send(
            SendSchema.parse({
              route: "auto",
              highStakes: false,
              checks: { format: "text", requiredText: [] },
              ...rest,
              sessionId,
              attachmentIds: [],
              auto: false,
            }),
          );
          const last = saved.messages.at(-1);
          return reply(res, 200, {
            sessionId: saved.id,
            reply: last?.role === "assistant" ? last.content : "",
            meta: last?.meta ?? null,
          });
        }
        return reply(res, 404, { error: "No such route." });
      } catch (e) {
        if (e instanceof z.ZodError)
          return reply(res, 400, {
            error:
              "Invalid input: " +
              e.issues
                .map((i) => i.path.join(".") + " " + i.message)
                .join("; "),
          });
        const status = (e as { status?: number }).status;
        // The message, never the stack and never a provider payload.
        reply(res, typeof status === "number" ? status : 500, {
          error: e instanceof Error ? e.message : "Operation failed.",
        });
      }
    })();
  });
}
