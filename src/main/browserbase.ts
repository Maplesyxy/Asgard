import { allowedUrl, readable, WEB_LIMITS, type Fetched } from "./web";
/**
 * Browserbase as the page fetcher.
 *
 * Two tiers, cheapest first. The Fetch API retrieves a page as markdown
 * through Browserbase's proxy network without running a browser; it is what
 * most pages need and it beats the plain HTTP fetcher on sites that block
 * unattended clients. When it comes back blocked (403/429/5xx) or thin -- a
 * page that is all JavaScript renders to nothing without a browser -- the
 * page is loaded in a real Browserbase session over CDP and its rendered
 * DOM is read instead. The session is released as soon as the page is read.
 *
 * The address filter is applied before anything leaves the machine, exactly
 * as for the direct fetcher: a Browserbase browser would happily open a
 * private address, so the check has to happen here.
 */
export const BROWSERBASE_API = "https://api.browserbase.com/v1";
export const BROWSERBASE_LIMITS = {
  /** Fewer characters of text than this means the page needed a browser. */
  minText: 400,
  /** Session lifetime requested; released explicitly, this is the backstop. */
  sessionSeconds: 60,
  navigateMs: 30000,
  settleMs: 10000,
};
export interface Rendered {
  url: string;
  html: string;
  title: string;
  status: number;
}
/** Opens `url` in the browser at `connectUrl` and returns the rendered page. */
export type Connector = (connectUrl: string, url: string) => Promise<Rendered>;
/**
 * The real connector: Playwright over CDP against the session's connect URL.
 * Loaded on demand so the module costs nothing until a session is needed.
 */
export const renderWithPlaywright: Connector = async (connectUrl, url) => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.connectOverCDP(connectUrl);
  try {
    // Browserbase's session comes with a context and page already open; using
    // them keeps the session recording intact.
    const context = browser.contexts()[0] ?? (await browser.newContext());
    const page = context.pages()[0] ?? (await context.newPage());
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: BROWSERBASE_LIMITS.navigateMs,
    });
    await page
      .waitForLoadState("networkidle", { timeout: BROWSERBASE_LIMITS.settleMs })
      .catch(() => {});
    return {
      url: page.url(),
      html: await page.content(),
      title: await page.title(),
      status: response?.status() ?? 200,
    };
  } finally {
    await browser.close().catch(() => {});
  }
};
function firstHeading(markdown: string) {
  return (/^#{1,3}\s+(.{1,200})$/m.exec(markdown)?.[1] ?? "")
    .trim()
    .replace(/\s+/g, " ");
}
function finish(
  url: string,
  status: number,
  title: string,
  body: string,
  via: string,
  extra: Partial<Fetched> = {},
): Fetched {
  const truncated = body.length > WEB_LIMITS.bytes;
  return {
    url,
    status,
    title,
    text: body.slice(0, WEB_LIMITS.bytes),
    bytes: body.length,
    at: new Date().toISOString(),
    truncated,
    via,
    ...extra,
  };
}
export async function browserbaseFetch(
  raw: string,
  key: string,
  options: {
    project?: string;
    fetcher?: typeof fetch;
    connect?: Connector;
  } = {},
): Promise<Fetched> {
  const checked = allowedUrl(raw);
  if (!checked.ok) throw new Error(checked.reason);
  const url = checked.url.toString();
  const fetcher = options.fetcher ?? fetch;
  const connect = options.connect ?? renderWithPlaywright;
  const headers = {
    "X-BB-API-Key": key,
    "content-type": "application/json",
  };
  const call = async (path: string, body: unknown) => {
    const r = await fetcher(BROWSERBASE_API + path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (r.status === 401 || r.status === 403)
      throw new Error(
        "Browserbase rejected the API key. Check it in Settings, or switch page fetching back to direct.",
      );
    return r;
  };
  // Tier one: the Fetch API, as markdown, through the proxy network.
  // `allowRedirects` is Browserbase's own, so the hops are followed in their
  // network and this side never sees the chain -- neither to validate it nor
  // to record it as provenance. That is a real gap and it is not the direct
  // fetcher's gap: a redirect resolved in Browserbase's infrastructure cannot
  // reach a service on *this* machine or this network, which is what
  // `allowedUrl` and `resolvesPublic` exist to stop. What it can reach is
  // whatever is private to Browserbase. Closing it properly means following
  // the hops here, which needs to know what their 3xx response carries, and
  // that has not been read off the live endpoint -- the Brave error contract
  // is why this codebase does not guess at those. Until then: the final
  // address is not recorded, and `pageFetcher: "direct"` is the mode with a
  // validated redirect chain.
  const fetched = await call("/fetch", {
    url,
    allowRedirects: true,
    proxies: true,
    format: "markdown",
  });
  let reason = "";
  if (fetched.ok) {
    const data = (await fetched.json()) as {
      statusCode: number;
      content: unknown;
      contentType?: string;
      encoding?: string;
    };
    const text = typeof data.content === "string" ? data.content : "";
    const blocked =
      data.statusCode === 403 ||
      data.statusCode === 429 ||
      data.statusCode >= 500;
    if (data.encoding === "base64")
      throw new Error(
        `That URL returned ${data.contentType || "a binary file"}, not text.`,
      );
    if (!blocked && text.trim().length >= BROWSERBASE_LIMITS.minText)
      return finish(
        url,
        data.statusCode,
        firstHeading(text),
        text,
        "browserbase",
      );
    reason = blocked
      ? `the site answered ${data.statusCode}`
      : "the page had almost no text without a browser";
  } else if (fetched.status === 504)
    reason = "the site took more than a minute to answer";
  else if (fetched.status === 502)
    reason = "the page was too large or its certificate failed";
  else
    throw new Error(
      `Browserbase could not fetch that page (HTTP ${fetched.status}).`,
    );
  // Tier two: a real browser session, released as soon as the page is read.
  const created = await call("/sessions", {
    ...(options.project ? { projectId: options.project } : {}),
    proxies: true,
    timeout: BROWSERBASE_LIMITS.sessionSeconds,
    browserSettings: { blockAds: true, solveCaptchas: true },
  });
  if (!created.ok)
    throw new Error(
      `Browserbase could not start a browser session (HTTP ${created.status}) after ${reason}.`,
    );
  const session = (await created.json()) as { id: string; connectUrl: string };
  try {
    const page = await connect(session.connectUrl, url);
    const body = readable(page.html);
    return finish(
      page.url || url,
      page.status,
      page.title ||
        (/<title[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(page.html)?.[1] ?? "")
          .trim()
          .replace(/\s+/g, " "),
      body,
      "browserbase-browser",
      page.url && page.url !== url ? { redirectedFrom: [url] } : {},
    );
  } finally {
    // Best effort: the session also expires on its own timeout.
    await call("/sessions/" + session.id, { status: "REQUEST_RELEASE" }).catch(
      () => {},
    );
  }
}
