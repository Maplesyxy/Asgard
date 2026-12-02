import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { guarded, trustedSender } from "../src/main/ipc";
import { ProviderError } from "../src/main/providers";

// The page the built app serves, and a caller that is that page's top frame
// in the main window. Each test changes one thing about it.
const origin = { renderer: "file:///app/dist/renderer/index.html" };
const page = { frameUrl: origin.renderer, fromWindow: true, topFrame: true };
const schema = z.object({ id: z.string().uuid() }).strict();
const id = "3f0b6c1e-4f5a-4d7e-9a57-0c2f4a8f6b11";

test("an IPC call from the app's own page, window and top frame is served with parsed arguments", async () => {
  const seen: unknown[] = [];
  const out = await guarded(page, origin, schema, { id }, (v) => {
    seen.push(v);
    return "ok";
  });
  assert.equal(out, "ok");
  assert.deepEqual(seen, [{ id }]);
});
test("a call from any other page is refused before its handler runs", async () => {
  let ran = 0;
  for (const frameUrl of [
    "https://example.com/",
    "file:///app/dist/renderer/other.html",
    origin.renderer + "?x=1",
    "about:srcdoc",
    undefined,
  ])
    await assert.rejects(
      () => guarded({ ...page, frameUrl }, origin, schema, { id }, () => ran++),
      /Untrusted IPC sender/,
      String(frameUrl),
    );
  assert.equal(ran, 0);
});
test("the right page in another window, or in a frame inside the window, is refused", async () => {
  let ran = 0;
  await assert.rejects(
    () =>
      guarded(
        { ...page, fromWindow: false },
        origin,
        schema,
        { id },
        () => ran++,
      ),
    /Untrusted IPC sender/,
  );
  await assert.rejects(
    () =>
      guarded(
        { ...page, topFrame: false },
        origin,
        schema,
        { id },
        () => ran++,
      ),
    /Untrusted IPC sender/,
  );
  assert.equal(ran, 0);
});
test("in development only the dev server's page is trusted, with or without the trailing slash", () => {
  const dev = { devURL: "http://127.0.0.1:5173", renderer: origin.renderer };
  assert.ok(trustedSender({ ...page, frameUrl: dev.devURL }, dev));
  assert.ok(trustedSender({ ...page, frameUrl: dev.devURL + "/" }, dev));
  assert.equal(
    trustedSender({ ...page, frameUrl: dev.devURL + "/x" }, dev),
    false,
  );
  // The built file is not the page while a dev server is configured.
  assert.equal(trustedSender(page, dev), false);
});
test("arguments that do not match the schema are refused, the handler is not called, and the message names the field", async () => {
  let ran = 0;
  for (const args of [{ id: "nope" }, {}, { id, extra: 1 }, "text", undefined])
    await assert.rejects(
      () => guarded(page, origin, schema, args, () => ran++),
      /^Error: Invalid input: /,
      JSON.stringify(args),
    );
  await assert.rejects(
    () => guarded(page, origin, schema, { id: "nope" }, () => ran++),
    /Invalid input: id /,
  );
  assert.equal(ran, 0);
});
test("a handler's failure reaches the page as a plain message: no SQL, and a provider's message kept", async () => {
  await assert.rejects(
    () =>
      guarded(page, origin, schema, { id }, () => {
        throw new Error(
          "SQLITE_CONSTRAINT: UNIQUE constraint failed: nodes.path",
        );
      }),
    (e: Error) =>
      e.message === "The local database operation could not be completed.",
  );
  await assert.rejects(
    () =>
      guarded(page, origin, schema, { id }, () => {
        throw new ProviderError(401);
      }),
    (e: Error) =>
      !(e instanceof ProviderError) &&
      /rejected the credentials/.test(e.message),
  );
  await assert.rejects(
    () =>
      guarded(page, origin, schema, { id }, () => {
        throw "a string";
      }),
    /Operation failed/,
  );
  await assert.rejects(
    () =>
      guarded(page, origin, schema, { id }, async () => {
        throw new Error("Wait for Astro to finish.");
      }),
    /Wait for Astro to finish/,
  );
});
