# Live checks: what works and what does not

## Works, at no cost

- **Turns on the keyless pool model** (`route: "pool"`). It calls tools: `run`, `skill_graph`, `script`, the tree tools. It is a weak model: expect several attempts at a tool's arguments, and do not judge answer quality by it.
- **The headless port**: start `electron . --headless` with `ASGARD_USER_DATA`, read the `ASGARD_READY` line for the address and token, then `POST /v1/send`. Nothing headless can approve anything, so a command turn is refused there by design.
- **The interface**: `npm run test:ui` already drives Settings, a seeded conversation, the strain note and the side panel. See `docs/design-docs/interface-tests.md`.
- **A module on its own**: bundle a small script with esbuild and run it with `ELECTRON_RUN_AS_NODE=1 node_modules/.bin/electron`, for example the real executor running the skill graph's tools.

## Does not work

- **Claude turns.** A development build on a scratch profile cannot decrypt the key the installed app sealed; a request fails at once as a transport error. Anything that needs Claude (the reviewer check, a fetch with private memory in context) has to be done by the user in the installed app.
- **Looking at a native dialog.** The recorder shows what the dialog was asked to display, not the dialog.
- **A streamed reply.** A seeded transcript has no stream.

## Traps

- `app.close()` hangs on the app's unsaved-session dialog. Kill the process.
- A seeded assistant message needs a complete `meta` (model, provider, tokens, cost, verified, issues, reason, escalated) or the renderer throws.
- Kill leftover `node_modules/electron` processes afterwards; a stray headless one was left running once.
- Commands are cut at about two minutes in this environment and long output is truncated: run in the background, write a log, read the log.
- The free model is sometimes slow or loops on tool calls. Give a turn a timeout and report it as not run rather than waiting.

## Script shape

```js
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/package.json");
const { _electron: electron } = require("playwright-core");
const app = await electron.launch({ args: ["."], env: { ...process.env, ASGARD_USER_DATA: profile } });
const page = await app.firstWindow();
await app.evaluate(({ dialog }) => {
  globalThis.asks = [];
  dialog.showMessageBox = async (...a) => {
    const o = a.length > 1 ? a[1] : a[0];
    globalThis.asks.push({ title: o.title, buttons: o.buttons });
    return { response: 1 };
  };
});
const id = await page.evaluate(async () => (await window.asgard.newSession("", false)).id);
const session = await page.evaluate((r) => window.asgard.send(r), { sessionId: id, text: "...", route: "pool", highStakes: false, checks: { format: "text", requiredText: [] } });
app.process().kill("SIGKILL");
```
