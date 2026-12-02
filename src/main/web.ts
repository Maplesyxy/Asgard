import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { Attachment } from "../shared/types";
/**
 * Reading the web. Fetching is done here in main, never in the renderer, and
 * what comes back is treated as hostile input: a page can contain text written
 * to steer whatever reads it. Three defences, in order of importance:
 *
 *  1. Provenance. Every fetch records the URL, the time and a hash, and the
 *     content is stored as an artifact node marked as untrusted data.
 *  2. Digestion. A worker reduces the page to what was asked for before the
 *     orchestrator sees it, so injected instructions arrive as reported speech
 *     inside a summary rather than as text in the orchestrator's own context.
 *  3. Address filtering. Loopback, link-local and private ranges are refused,
 *     so a fetch cannot reach a service on this machine or a cloud metadata
 *     endpoint that would hand out credentials.
 */
export const WEB_LIMITS = {
  bytes: 2 * 1024 * 1024,
  timeoutMs: 20000,
  redirects: 3,
};
/**
 * Host names that are never fetched, whatever they resolve to. Single-label
 * names are included because they can only resolve through a local search
 * domain, and `metadata.google.internal` is the shape of every cloud
 * metadata alias.
 */
const LOCAL_NAME =
  /(^localhost$|\.localhost$|\.local$|\.internal$|\.home$|\.lan$)/i;
/**
 * Whether a dotted-quad address is in any special-use block. Written out per
 * block rather than as a regex because a regex over dotted quads is where
 * ranges like 100.64/10 and 198.18/15 get forgotten -- they were.
 *
 * URL parsing normalises the integer and octal spellings before this sees
 * them: `http://2130706433/`, `http://0177.0.0.1/` and `http://127.1/` all
 * arrive as 127.0.0.1. Verified against this Node build rather than assumed.
 */
function ipv4Special(ip: string) {
  const parts = ip.split(".").map(Number);
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  )
    return true;
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8, "this network"
  if (a === 10) return true; // RFC1918
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local, and the metadata endpoint
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // RFC6598 carrier NAT
  if (a === 198 && (b === 18 || b === 19)) return true; // RFC2544 benchmarking
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF protocol, TEST-NET-1
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a === 192 && b === 88 && c === 99) return true; // deprecated 6to4 relay
  if (a >= 224) return true; // multicast, reserved, 255.255.255.255
  return false;
}
/** Whether an IPv6 literal is in any special-use block. Brackets optional. */
function ipv6Special(raw: string) {
  const ip = raw
    .replace(/^\[|\]$/g, "")
    .toLowerCase()
    .split("%")[0];
  if (ip === "::" || ip === "::1") return true; // unspecified, loopback
  // An IPv4-mapped or IPv4-translated address is an IPv4 destination wearing
  // a v6 spelling: `[::ffff:127.0.0.1]` normalises to `[::ffff:7f00:1]`, which
  // matched nothing in the old regex and reached loopback.
  const mapped = /^::ffff:(?:0:)?(.+)$/.exec(ip);
  if (mapped) {
    const tail = mapped[1];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(tail)) return ipv4Special(tail);
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hex) {
      const n = (parseInt(hex[1], 16) << 16) | parseInt(hex[2], 16);
      return ipv4Special(
        [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(
          ".",
        ),
      );
    }
    return true;
  }
  if (/^fe[89ab]/.test(ip)) return true; // fe80::/10 link-local
  if (/^f[cd]/.test(ip)) return true; // fc00::/7 unique local
  if (/^ff/.test(ip)) return true; // ff00::/8 multicast
  if (ip.startsWith("64:ff9b:")) return true; // NAT64
  if (ip.startsWith("100:")) return true; // 100::/64 discard-only
  if (ip.startsWith("2001:db8")) return true; // documentation
  if (ip.startsWith("2002:")) return true; // 6to4, wraps an arbitrary v4
  return false;
}
/** Whether a bare address literal is one we refuse. */
export function privateAddress(host: string) {
  if (isIP(host) === 4) return ipv4Special(host);
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIP(bare) === 6) return ipv6Special(bare);
  return false;
}
/**
 * Refuse anything that is not a public web address. Lexical only: this
 * decides on the URL as written, which is all a caller holds before a DNS
 * lookup. `resolvesPublic` is the other half and the fetcher calls both.
 */
export function allowedUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false as const, reason: "That is not a valid URL." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return { ok: false as const, reason: "Only http and https are fetched." };
  if (url.username || url.password)
    return { ok: false as const, reason: "URLs with credentials are refused." };
  const host = url.hostname;
  // Address literals are classified; names are checked as names. The order
  // matters: a public IPv6 literal contains no dot, so running the
  // single-label rule over it refused `[2606:4700::1111]` as if it were an
  // intranet host.
  if (isIP(host.replace(/^\[|\]$/g, ""))) {
    if (privateAddress(host))
      return {
        ok: false as const,
        reason:
          "That address is on this machine or a private network. Fetching is limited to the public web so it cannot reach local services or a metadata endpoint.",
      };
    return { ok: true as const, url };
  }
  if (LOCAL_NAME.test(host) || !host.includes("."))
    return {
      ok: false as const,
      reason:
        "That name only resolves on this machine or this network, so it is not fetchable.",
    };
  return { ok: true as const, url };
}
/**
 * The half of the check that needs the network: what the name actually
 * resolves to. A public name pointed at 169.254.169.254 passes every lexical
 * check ever written, so the lookup has to happen before the request goes
 * out, and every address the name resolves to has to be public -- one bad
 * answer in a round-robin set is enough.
 *
 * The addresses that passed are returned, and `fetchPage` connects to one of
 * them and to nothing else (`pinnedFetch`). Checking a name and then letting
 * the HTTP client resolve it again leaves a gap in which the answer can
 * change, which is what DNS rebinding is.
 */
export async function resolvesPublic(hostname: string) {
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (isIP(bare))
    return privateAddress(hostname)
      ? {
          ok: false,
          reason: `${hostname} is on this machine or a private network.`,
        }
      : { ok: true, addresses: [bare] };
  let addrs: { address: string }[];
  try {
    addrs = await lookup(bare, { all: true, verbatim: true });
  } catch {
    return { ok: false, reason: `${hostname} does not resolve.` };
  }
  const bad = addrs.find((a) => privateAddress(a.address));
  if (bad)
    return {
      ok: false,
      reason: `${hostname} resolves to ${bad.address}, which is on this machine or a private network.`,
    };
  if (!addrs.length)
    return { ok: false, reason: `${hostname} does not resolve.` };
  return { ok: true, addresses: addrs.map((a) => a.address) };
}
export type Resolved = { ok: boolean; reason?: string; addresses?: string[] };
/**
 * One request to a URL, connected to `address` and to nothing else.
 *
 * The name in the URL is not resolved again: the socket's lookup answers
 * with the address that was already validated, whatever DNS says by now.
 * The `Host` header and the TLS server name stay the URL's own host, so
 * virtual hosting and certificate checks work as they would have. Redirects
 * are never followed here; the caller checks each hop itself.
 *
 * This is node:http rather than `fetch` because the built-in fetch offers no
 * supported way to fix the address without importing its internals.
 */
export function pinnedFetch(
  target: string,
  address: string,
  init: { signal?: AbortSignal; headers?: Record<string, string> } = {},
): Promise<Response> {
  const url = new URL(target);
  const family = isIP(address);
  if (!family) return Promise.reject(new Error("Not an address: " + address));
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise<Response>((resolve, reject) => {
    const req = send(
      url,
      {
        method: "GET",
        signal: init.signal,
        headers: {
          // Some sites refuse a request that names no client at all (seen
          // live: Wikipedia answers 403). The name says nothing about the
          // user or the machine.
          "user-agent": "Asgard",
          ...init.headers,
          "accept-encoding": "gzip, deflate, br",
        },
        // Called for the URL's host; answers with the pinned address in both
        // of the shapes Node asks for.
        lookup: (_host, options, done) => {
          const all = typeof options === "object" && options?.all;
          if (all) (done as any)(null, [{ address, family }]);
          else (done as any)(null, address, family);
        },
      },
      (res) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers))
          for (const v of Array.isArray(value) ? value : [value])
            if (v !== undefined) headers.append(name, v);
        const status = res.statusCode ?? 0;
        const encoding = String(res.headers["content-encoding"] ?? "")
          .trim()
          .toLowerCase();
        const decoded =
          encoding === "gzip" || encoding === "x-gzip"
            ? res.pipe(createGunzip())
            : encoding === "deflate"
              ? res.pipe(createInflate())
              : encoding === "br"
                ? res.pipe(createBrotliDecompress())
                : res;
        // A reader that stops early (the byte cap) ends the transfer.
        decoded.on("close", () => res.destroy());
        decoded.on("error", () => res.destroy());
        const bodiless = status === 204 || status === 304 || status < 200;
        if (bodiless) res.resume();
        resolve(
          new Response(
            bodiless
              ? null
              : (Readable.toWeb(decoded) as unknown as ReadableStream),
            { status: status >= 200 && status <= 599 ? status : 502, headers },
          ),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}
/**
 * Read a response body, stopping at `limit` bytes rather than after them.
 * Returns the decoded text, the byte count actually read, and whether the
 * stream still had more when we stopped.
 */
async function readCapped(response: Response, limit: number) {
  const reader = response.body?.getReader();
  // Not every response exposes a stream -- a 204, and any caller that hands
  // in a response object rather than a real one. There is nothing to stream
  // then, so read it and cap it, measuring in bytes rather than code units
  // so a multi-byte page is still cut at the right place.
  if (!reader) {
    const whole =
      typeof response.text === "function" ? await response.text() : "";
    const encoded = new TextEncoder().encode(whole);
    const truncated = encoded.byteLength > limit;
    const kept = truncated ? encoded.subarray(0, limit) : encoded;
    return {
      body: new TextDecoder("utf-8", { fatal: false }).decode(kept),
      bytes: kept.byteLength,
      truncated,
    };
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0,
    truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const room = limit - bytes;
      if (value.byteLength >= room) {
        chunks.push(value.subarray(0, room));
        bytes = limit;
        truncated = true;
        break;
      }
      chunks.push(value);
      bytes += value.byteLength;
    }
  } finally {
    // Stops the transfer instead of leaving the socket draining a body
    // nobody is going to read.
    await reader.cancel().catch(() => {});
  }
  const joined = new Uint8Array(bytes);
  let at = 0;
  for (const c of chunks) {
    joined.set(c, at);
    at += c.byteLength;
  }
  return {
    body: new TextDecoder("utf-8", { fatal: false }).decode(joined),
    bytes,
    truncated,
  };
}
/** Strip a page to readable text. Scripts and styles are dropped entirely. */
export function readable(html: string) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t ]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export interface Fetched {
  url: string;
  /** Every earlier hop, when the fetch was redirected. */
  redirectedFrom?: string[];
  status: number;
  title: string;
  text: string;
  /** The body as served (HTML or other), before it was made readable; capped. */
  source?: string;
  bytes: number;
  at: string;
  truncated: boolean;
  /** Which fetcher produced it, when not the direct one. */
  via?: string;
}
export async function fetchPage(
  raw: string,
  /**
   * A stand-in for the network, for tests. Left out, each hop is requested
   * with `pinnedFetch` at an address the resolver has just validated.
   */
  fetcher?: typeof fetch,
  net: {
    resolve?: (hostname: string) => Promise<Resolved>;
    connect?: typeof pinnedFetch;
  } = {},
): Promise<Fetched> {
  const resolve = net.resolve ?? resolvesPublic;
  const connect = net.connect ?? pinnedFetch;
  const checked = allowedUrl(raw);
  if (!checked.ok) throw new Error(checked.reason);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEB_LIMITS.timeoutMs);
  try {
    // Redirects are followed by hand, because `redirect: "follow"` would check
    // only the address the model supplied. A public page is free to answer 302
    // Location: http://169.254.169.254/ and the built-in follower would fetch
    // it without ever consulting allowedUrl again -- the address filter is
    // worth nothing if it only guards the first hop. Every hop is re-checked
    // against the same rules, and the chain is capped.
    let target = checked.url.toString();
    let response!: Awaited<ReturnType<typeof fetch>>;
    const chain: string[] = [];
    for (let hop = 0; ; hop++) {
      // Every hop, not just the first: the lexical check passes a public name
      // and the lookup is what catches one aimed at a private address.
      const dns = await resolve(new URL(target).hostname);
      if (!dns.ok)
        throw new Error(
          hop === 0
            ? `That URL is not fetchable: ${dns.reason}`
            : `That URL redirected to an address that is not fetchable: ${dns.reason}`,
        );
      const headers = {
        accept: "text/html,text/plain,text/markdown,application/json",
      };
      // The name is resolved once per hop, above, and the request goes to an
      // address from that answer. Asking the client to resolve it again is
      // the gap DNS rebinding uses.
      const address = dns.addresses?.[0];
      if (!fetcher && !address)
        throw new Error("That URL is not fetchable: it did not resolve.");
      response = fetcher
        ? await fetcher(target, {
            signal: controller.signal,
            redirect: "manual",
            headers,
          })
        : await connect(target, address!, {
            signal: controller.signal,
            headers,
          });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) break;
      if (hop >= WEB_LIMITS.redirects)
        throw new Error(
          `That URL redirected more than ${WEB_LIMITS.redirects} times; it is probably a loop.`,
        );
      // Relative Locations are legal and common, so resolve before checking.
      const next = allowedUrl(new URL(location, target).toString());
      if (!next.ok)
        throw new Error(
          `That URL redirected to an address that is not fetchable: ${next.reason}`,
        );
      chain.push(target);
      target = next.url.toString();
    }
    const type = response.headers.get("content-type") ?? "";
    if (!/text\/|json|xml/i.test(type))
      throw new Error(
        `That URL returned ${type || "a binary file"}, not text.`,
      );
    // Read with the cap applied as the bytes arrive. `response.text()` buffered
    // the whole body first and only then measured it, so the limit bounded
    // what was kept and not what was downloaded -- a 500MB answer was fully
    // in memory before anything checked. It also measured `String.length`,
    // which counts UTF-16 code units, so multi-byte text was cut at the wrong
    // place and the reported size was not bytes.
    const { body, bytes, truncated } = await readCapped(
      response,
      WEB_LIMITS.bytes,
    );
    const text = readable(body);
    return {
      // The address the content actually came from, not the one asked for:
      // provenance on a redirected fetch is the final hop.
      url: target,
      ...(chain.length ? { redirectedFrom: chain } : {}),
      status: response.status,
      title: (/<title[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(body)?.[1] ?? "")
        .trim()
        .replace(/\s+/g, " "),
      text,
      // Kept for callers that need the markup itself; the digest path reads
      // `text`. Capped so a filed page stays a page, not a download.
      source: body.slice(0, 120000),
      bytes,
      at: new Date().toISOString(),
      truncated,
    };
  } finally {
    clearTimeout(timer);
  }
}
export type WebDescriptor = Pick<Attachment, "name" | "label" | "bytes">;
