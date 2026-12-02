import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { fetchPage, pinnedFetch } from "../src/main/web";

// --- the connection goes to the validated address ---------------------------------
/** A page server on loopback. The tests reach it under a name DNS has never heard of. */
async function pageServer() {
  const seen: { host: string; url: string; agent: string }[] = [];
  const server = createServer((req, res) => {
    seen.push({
      host: String(req.headers.host),
      url: String(req.url),
      agent: String(req.headers["user-agent"]),
    });
    if (req.url === "/zipped") {
      res.writeHead(200, {
        "content-type": "text/html",
        "content-encoding": "gzip",
      });
      res.end(gzipSync("<title>Zipped</title><p>squeezed body</p>"));
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<title>Pinned</title><p>served from the pinned address</p>");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    seen,
    close: () => new Promise((done) => server.close(done)),
  };
}
test("a pinned request connects to the address it was given and never resolves the name", async () => {
  const s = await pageServer();
  try {
    // `.invalid` cannot resolve. If the client looked the name up, this fails.
    const r = await pinnedFetch(
      `http://rebind.invalid:${s.port}/page`,
      "127.0.0.1",
    );
    // A request that names no client is refused by some sites.
    assert.equal(s.seen.at(-1)!.agent, "Asgard");
    assert.equal(r.status, 200);
    assert.match(await r.text(), /served from the pinned address/);
    // The server is still addressed by name, so virtual hosting keeps working.
    assert.equal(s.seen[0].host, `rebind.invalid:${s.port}`);
    const zipped = await pinnedFetch(
      `http://rebind.invalid:${s.port}/zipped`,
      "127.0.0.1",
    );
    assert.match(await zipped.text(), /squeezed body/);
    await assert.rejects(
      () => pinnedFetch(`http://rebind.invalid:${s.port}/`, "not-an-address"),
      /Not an address/,
    );
  } finally {
    await s.close();
  }
});
test("a name that answers public when checked and private afterwards is never connected to at the private address", async () => {
  // The rebinding attack: the first answer passes the check, the second is
  // the one the attacker wants the request to use.
  const answers = ["93.184.216.34", "127.0.0.1", "169.254.169.254"];
  let asked = 0;
  const connected: string[] = [];
  const page = await fetchPage("https://rebind.example.com/", undefined, {
    resolve: async () => ({ ok: true, addresses: [answers[asked++]] }),
    connect: async (_url, address) => {
      connected.push(address);
      return new Response("<title>ok</title>hello", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    },
  });
  assert.equal(page.title, "ok");
  assert.equal(asked, 1, "the name is resolved once, by the check");
  assert.deepEqual(connected, ["93.184.216.34"]);
});
test("every redirect hop is resolved, checked and pinned on its own", async () => {
  const table: Record<string, string> = {
    "first.example.com": "93.184.216.34",
    "second.example.com": "151.101.1.1",
    "inside.example.com": "10.0.0.7",
  };
  const connected: [string, string][] = [];
  const net = (to: Record<string, string>) => ({
    resolve: async (host: string) =>
      /^10\./.test(table[host])
        ? { ok: false, reason: `${host} resolves to ${table[host]}` }
        : { ok: true, addresses: [table[host]] },
    connect: async (url: string, address: string) => {
      connected.push([new URL(url).hostname, address]);
      const next = to[new URL(url).hostname];
      return next
        ? new Response(null, { status: 302, headers: { location: next } })
        : new Response("landed", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
    },
  });
  const page = await fetchPage(
    "https://first.example.com/",
    undefined,
    net({ "first.example.com": "https://second.example.com/" }),
  );
  assert.equal(page.text, "landed");
  assert.deepEqual(connected, [
    ["first.example.com", "93.184.216.34"],
    ["second.example.com", "151.101.1.1"],
  ]);
  connected.length = 0;
  await assert.rejects(
    () =>
      fetchPage(
        "https://first.example.com/",
        undefined,
        net({ "first.example.com": "https://inside.example.com/" }),
      ),
    /redirected to an address that is not fetchable/,
  );
  assert.deepEqual(
    connected,
    [["first.example.com", "93.184.216.34"]],
    "nothing was sent to the private hop",
  );
});
test("the real transport uses the resolver's answer, end to end", async () => {
  const s = await pageServer();
  try {
    // The resolver here stands in for a check that passed; the point is that
    // the request goes where it said and nowhere DNS might say instead.
    const page = await fetchPage(
      `http://rebind.invalid.example:${s.port}/`,
      undefined,
      { resolve: async () => ({ ok: true, addresses: ["127.0.0.1"] }) },
    );
    assert.equal(page.title, "Pinned");
    assert.equal(s.seen.length, 1);
  } finally {
    await s.close();
  }
});
