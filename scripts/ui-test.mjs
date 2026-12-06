// Interaction tests for the built app: `npm run test:ui`.
//
// The unit suite never opens a window, so nothing there can say whether the
// page renders, whether the bridge carries what the page expects, or whether
// a setting survives a restart. This script launches the built app on a
// scratch profile (never the real data folder), drives it the way a person
// would, and exits non-zero if any check fails. It needs a display, takes
// about a minute, and makes no model call, so it is not part of `npm test`.
//
//   node scripts/ui-test.mjs            build, then run
//   node scripts/ui-test.mjs --no-build run against the dist that is there
import { createRequire } from "node:module";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repo = process.cwd();
const require = createRequire(join(repo, "package.json"));
const { _electron: electron } = require("playwright-core");
const shots = join(repo, "work/ui-shots");
mkdirSync(shots, { recursive: true });

if (!process.argv.includes("--no-build")) {
  const built = spawnSync("npm", ["run", "build"], {
    cwd: repo,
    stdio: "ignore",
  });
  if (built.status !== 0) {
    console.error("npm run build failed; run it by hand to see why.");
    process.exit(2);
  }
}
if (!existsSync(join(repo, "dist/main/index.cjs"))) {
  console.error("There is no build in dist/. Run without --no-build.");
  process.exit(2);
}

const profile = mkdtempSync(join(tmpdir(), "asgard-ui-"));
const results = [];
let failed = 0;
/** One named check. A failure is recorded and the run goes on. */
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push(`ok    ${name}${detail ? "  (" + detail + ")" : ""}`);
  } catch (e) {
    failed++;
    results.push(
      `FAIL  ${name}\n      ${String(e?.message ?? e)
        .split("\n")[0]
        .slice(0, 300)}`,
    );
  }
}
const must = (condition, message) => {
  if (!condition) throw new Error(message);
};

let app = null;
const errors = [];
async function launch() {
  app = await electron.launch({
    args: ["."],
    cwd: repo,
    env: { ...process.env, ASGARD_USER_DATA: profile },
  });
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
  await page.waitForLoadState("domcontentloaded");
  await page.getByText("New chat").first().waitFor({ timeout: 15000 });
  return page;
}
/**
 * Closing politely would raise the app's own "this chat is not filed yet"
 * dialog and wait for an answer, so the process is ended instead. Everything
 * the tests rely on has been written by then: SQLite commits each change.
 */
async function quit() {
  const proc = app?.process();
  app = null;
  if (!proc || proc.exitCode !== null) return;
  await new Promise((done) => {
    proc.once("exit", done);
    proc.kill("SIGKILL");
    setTimeout(done, 3000);
  });
}
const shot = (page, name) =>
  page.screenshot({ path: join(shots, name + ".png") }).catch(() => {});

// The methods the page is promised, read from the interface it is typed by.
const types = readFileSync(join(repo, "src/shared/types.ts"), "utf8");
const declared = [
  ...types
    .slice(types.indexOf("export interface API {"))
    .split("\ndeclare global")[0]
    .matchAll(/^  (\w+)\(/gm),
]
  .map((m) => m[1])
  .sort();

const fence = (lang, code) => "```" + lang + "\n" + code + "\n```";
const V1 = `# gate_counter.py
import time
from gpiozero import DigitalInputDevice

DEBOUNCE_S = 0.002

class GateCounter:
    def __init__(self, pin):
        self.gate = DigitalInputDevice(pin, pull_up=True)
        self.count = 0
        self._broken_at = None

    def _beam_restored(self):
        held = time.monotonic() - self._broken_at
        if held < DEBOUNCE_S:
            return
        self.count += 1`;
const V2 = V1.replace("0.002", "0.004").replace(
  "        self.count += 1",
  "        self.on_jam(self.count)\n        self.count += 1",
);
const HTML = `<!doctype html><meta charset="utf-8">
<h1>Dispenser status</h1>
<p>Morning dose</p>
<script>document.body.innerHTML = "SCRIPT RAN"</script>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><rect width="120" height="60" fill="#fff"/><text x="8" y="20" font-size="10">Beam signal</text></svg>`;
const meta = (extra = {}) => ({
  model: "claude-sonnet-5",
  provider: "claude",
  tier: "quick",
  tokens: 1840,
  cost: 0.012,
  verified: true,
  issues: [],
  reason: "Quick tier",
  escalated: false,
  ...extra,
});

let sessionId = "";
let graph = "not reached";
try {
  // ---- first run: a fresh profile -------------------------------------------
  let page = await launch();
  await check(
    "the bridge carries exactly the methods the API interface declares",
    async () => {
      const exposed = await page.evaluate(() =>
        Object.keys(window.asgard).sort(),
      );
      must(declared.length > 20, "could not read the API interface");
      must(
        JSON.stringify(exposed) === JSON.stringify(declared),
        `bridge ${exposed.filter((k) => !declared.includes(k))} / interface ${declared.filter((k) => !exposed.includes(k))}`,
      );
      return `${exposed.length} methods`;
    },
  );
  await check(
    "the page has no Node: no require, no process, no ipcRenderer",
    async () => {
      const leaked = await page.evaluate(() =>
        ["require", "process", "module", "ipcRenderer", "Buffer"].filter(
          (k) => typeof window[k] !== "undefined",
        ),
      );
      must(leaked.length === 0, "exposed to the page: " + leaked.join(", "));
    },
  );
  await check(
    "an IPC call with a bad argument is refused with a plain message",
    async () => {
      const said = await page.evaluate(async () => {
        const out = [];
        for (const call of [
          () => window.asgard.read(42),
          () => window.asgard.renameSession("not-a-uuid", "x"),
          () => window.asgard.saveText({ name: "", text: "x", extra: true }),
        ])
          out.push(
            await call().then(
              () => "served",
              (e) => String(e.message),
            ),
          );
        return out;
      });
      must(
        said.every((s) => /Invalid input/.test(s)),
        "answers were: " + said.join(" | "),
      );
    },
  );

  await check(
    "Settings opens and every tab renders at least one card",
    async () => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.locator("h1", { hasText: "Settings" }).waitFor();
      const tabs = page.locator(".settings-tabs button");
      const count = await tabs.count();
      must(count === 6, `expected 6 tabs, found ${count}`);
      const seen = [];
      for (let i = 0; i < count; i++) {
        await tabs.nth(i).click();
        const cards = await page.locator(".page .card h3").allInnerTexts();
        must(cards.length > 0, `tab ${i + 1} rendered no card`);
        seen.push(`${(await tabs.nth(i).innerText()).trim()}: ${cards.length}`);
      }
      return seen.join(", ");
    },
  );
  await check("the provider cards and the free-pool card render", async () => {
    await page
      .locator(".settings-tabs button", { hasText: "Providers" })
      .click();
    const cards = (await page.locator(".page .card h3").allInnerTexts()).map(
      (t) => t.replace(/\s+/g, " ").trim(),
    );
    for (const name of ["Claude", "ChatGPT", "Gemini", "DeepSeek", "Free pool"])
      must(
        cards.some((c) => c.startsWith(name)),
        `no ${name} card among: ${cards.join(" | ")}`,
      );
    must(
      (await page.getByText("Not connected").count()) >= 4,
      "a fresh profile should show providers as not connected",
    );
    await shot(page, "1-settings-providers");
  });
  let rounds = 0;
  await check("a changed setting is saved", async () => {
    await page
      .locator(".settings-tabs button", { hasText: "Loop & research" })
      .click();
    const input = page.getByLabel("Tool rounds per turn");
    rounds = Number(await input.inputValue()) === 17 ? 18 : 17;
    await input.fill(String(rounds));
    await page.getByRole("button", { name: /Save settings/ }).click();
    await page.getByText("Settings saved").first().waitFor({ timeout: 8000 });
    const stored = await page.evaluate(
      async () => (await window.asgard.settings()).values.toolRounds,
    );
    must(stored === rounds, `stored ${stored}, typed ${rounds}`);
  });

  await check(
    "the Skill graph button gives its reason when the folder is not there",
    async () => {
      const missing = join(profile, "no-such-graph");
      await page.evaluate(async (dir) => {
        const s = await window.asgard.settings();
        await window.asgard.saveSettings(
          { ...s.values, skillGraphDir: dir },
          {},
        );
      }, missing);
      await page
        .getByRole("button", { name: "Skill graph", exact: true })
        .click();
      await page
        .getByText("The skill graph could not be opened")
        .first()
        .waitFor({ timeout: 8000 });
      const said = await page
        .getByText("The skill graph could not be opened")
        .first()
        .innerText();
      must(/does not exist/.test(said), "the reason shown was: " + said);
      must(app.windows().length === 1, "a window opened anyway");
      await shot(page, "2-skill-graph-reason");
    },
  );
  await check(
    "the Skill graph button opens the graph's page when the folder is usable",
    async () => {
      // Back to the default folder. Whether it exists is this machine's
      // business; the page is only read, never written, either way.
      const answer = await page.evaluate(async () => {
        const s = await window.asgard.settings();
        await window.asgard.saveSettings(
          { ...s.values, skillGraphDir: "" },
          {},
        );
        return window.asgard.openSkillGraph();
      });
      if (!answer.opened) {
        graph = "not available here: " + answer.reason;
        return graph;
      }
      const deadline = Date.now() + 8000;
      while (app.windows().length < 2 && Date.now() < deadline)
        await page.waitForTimeout(150);
      const other = app.windows().find((w) => w !== page);
      must(other, "openSkillGraph said opened but no second window appeared");
      await other.waitForLoadState("domcontentloaded").catch(() => {});
      const url = other.url();
      must(/^file:.*index\.html$/.test(url), "the window shows " + url);
      const bridged = await other
        .evaluate(() => typeof window.asgard)
        .catch(() => "unknown");
      must(bridged === "undefined", "the graph window has the app's bridge");
      await other
        .screenshot({ path: join(shots, "3-skill-graph-window.png") })
        .catch(() => {});
      await other.close().catch(() => {});
      graph =
        "opened " + url.replace(/^file:\/\/.*\/([^/]+\/index\.html)$/, "$1");
      return graph;
    },
  );

  await check(
    "a conversation and two notes can be made through the bridge",
    async () => {
      sessionId = await page.evaluate(async () => {
        const s = await window.asgard.newSession("", false);
        await window.asgard.renameSession(s.id, "UI test chat");
        for (const [name, text] of [
          ["ui-note-one", "A pill blocks the gate for about 9 ms."],
          ["ui-note-two", "Two breaks closer than 12 ms mean a jam."],
        ])
          await window.asgard.write({
            path: "/" + name,
            kind: "fact",
            title: name,
            content: text,
            summary: text,
          });
        return s.id;
      });
      must(/^[0-9a-f-]{36}$/.test(sessionId), "no session id came back");
    },
  );
  await quit();

  // ---- between runs: write a transcript the way the app stores one ------------
  const at = new Date().toISOString();
  const transcript = [
    { role: "user", content: "Write the gate debounce.", at },
    {
      role: "assistant",
      content:
        "First draft.\n\n" +
        fence("python", V1) +
        "\n\nThen:\n\n" +
        fence("bash", "pip install gpiozero"),
      at,
      meta: meta({
        strain: { score: 2, reasons: ["earlier tool results were cleared"] },
      }),
    },
    { role: "user", content: "Add jam detection and a status page.", at },
    {
      role: "assistant",
      content:
        "With jam detection.\n\n" +
        fence("python", V2) +
        "\n\nThe page:\n\n" +
        fence("html", HTML) +
        "\n\nThe figure:\n\n" +
        fence("svg", SVG),
      at,
      meta: meta({
        strain: { score: 3, reasons: ["the window is nearly full"] },
        actions: [
          { ok: true, tool: "tree_write", target: "/ui-note-one" },
          { ok: true, tool: "tree_write", target: "/ui-note-two" },
        ],
      }),
    },
  ];
  const db = join(
    profile,
    readdirSync(profile).find((f) => f.endsWith(".sqlite")),
  );
  const wrote = execFileSync(
    "sqlite3",
    [
      db,
      `UPDATE nodes SET content='${JSON.stringify(transcript).replace(/'/g, "''")}' WHERE path LIKE '%/${sessionId}/raw'; SELECT changes();`,
    ],
    { encoding: "utf8" },
  ).trim();
  await check("the transcript was written where the app keeps it", async () =>
    must(wrote === "1", "rows changed: " + wrote),
  );

  // ---- second run: the same profile, restarted ---------------------------------
  page = await launch();
  await check(
    "the saved setting survived a restart, in the store and on the screen",
    async () => {
      const stored = await page.evaluate(
        async () => (await window.asgard.settings()).values.toolRounds,
      );
      must(
        stored === rounds,
        `after restart the store holds ${stored}, not ${rounds}`,
      );
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page
        .locator(".settings-tabs button", { hasText: "Loop & research" })
        .click();
      const shown = await page.getByLabel("Tool rounds per turn").inputValue();
      must(Number(shown) === rounds, `the field shows ${shown}`);
    },
  );
  await check(
    "the seeded conversation opens: cards for long, page and drawing blocks, plain code for a short one",
    async () => {
      await page.getByText("UI test chat").first().click();
      await page.locator(".art-card").first().waitFor({ timeout: 8000 });
      const cards = await page.locator(".art-card").count();
      const plain = await page.locator(".code-block").count();
      must(cards === 4 && plain === 1, `cards ${cards}, plain blocks ${plain}`);
      const names = await page.locator(".art-card .art-meta b").allInnerTexts();
      must(
        names.filter((n) => n === "gate_counter.py").length === 2 &&
          names.includes("HTML page") &&
          names.includes("SVG drawing"),
        "card names: " + names.join(" | "),
      );
    },
  );
  await check("the strain note renders with its reasons", async () => {
    const note = page.locator(".strain-note");
    await note.waitFor({ timeout: 5000 });
    const text = await note.innerText();
    must(
      /pressing on its context/.test(text) &&
        /the window is nearly full/.test(text),
      "the note says: " + text,
    );
    await note.scrollIntoViewIfNeeded();
    await shot(page, "4-strain-note");
  });
  const cards = page.locator(".art-card");
  await check("a card opens the side panel on that item", async () => {
    await cards.nth(1).click();
    await page.locator(".artifact-panel").waitFor({ timeout: 5000 });
    const title = await page.locator(".artifact-title").innerText();
    must(title === "gate_counter.py", "the panel shows " + title);
    must(
      (await page.locator(".artifact-rail button").count()) === 1,
      "one rail icon expected",
    );
  });
  await check(
    "the version slider finds both versions and marks the changed lines",
    async () => {
      const label = page.locator(".artifact-scrub .lbl");
      must(
        /Version 2 of 2, 2 lines changed/.test(await label.innerText()),
        await label.innerText(),
      );
      must(
        (await page.locator(".artifact-code .ln.chg").count()) === 2,
        "two changed lines expected",
      );
      await page.locator(".artifact-scrub .track").focus();
      await page.keyboard.press("ArrowLeft");
      await page
        .getByText("Version 1 of 2, first draft")
        .waitFor({ timeout: 3000 });
      must(
        (await page.locator(".artifact-code .ln.chg").count()) === 0,
        "the first draft marks nothing",
      );
      await page.keyboard.press("ArrowRight");
      await shot(page, "5-panel-versions");
    },
  );
  await check(
    "a page shows code and preview side by side, and its script does not run",
    async () => {
      await cards.nth(2).click();
      await page.locator(".artifact-split").waitFor({ timeout: 5000 });
      const shown = (
        await page.frameLocator(".artifact-frame").locator("body").innerText()
      ).replace(/\s+/g, " ");
      must(
        /Dispenser status/.test(shown) && !/SCRIPT RAN/.test(shown),
        "the frame shows: " + shown,
      );
      must(
        /<h1>Dispenser status<\/h1>/.test(
          await page.locator(".split-code").innerText(),
        ),
        "the code side is missing",
      );
      const before = await page.locator(".split-handle").boundingBox();
      await page.mouse.move(before.x + before.width / 2, before.y + 120);
      await page.mouse.down();
      await page.mouse.move(before.x + before.width / 2 + 90, before.y + 120, {
        steps: 4,
      });
      await page.mouse.up();
      const after = await page.locator(".split-handle").boundingBox();
      must(
        after.x - before.x > 60,
        `the divider moved ${Math.round(after.x - before.x)}px`,
      );
      await shot(page, "6-panel-split");
    },
  );
  await check(
    "the rail holds one icon per open item and switches between them",
    async () => {
      await cards.nth(3).click();
      await page.waitForTimeout(300);
      const rail = page.locator(".artifact-rail button");
      must((await rail.count()) === 3, `rail icons: ${await rail.count()}`);
      await rail.nth(0).click();
      must(
        (await page.locator(".artifact-title").innerText()) ===
          "gate_counter.py",
        "the first icon did not select the first item",
      );
    },
  );
  await check(
    "several saved notes are one count that fans out, and a note opens in the panel",
    async () => {
      const count = page.locator(".artifact-chips .count");
      must(
        /2 notes saved/.test(await count.innerText()),
        await count.innerText(),
      );
      await count.click();
      await page.locator(".artifact-chips.out .fan").first().click();
      await page.locator(".artifact-doc").waitFor({ timeout: 5000 });
      must(
        /9 ms/.test(await page.locator(".artifact-doc").innerText()),
        "the note's text is not shown",
      );
      must(
        (await page.locator(".artifact-rail button").count()) === 4,
        "the note should be a fourth rail icon",
      );
    },
  );
  await check(
    "the panel is dragged wider from its edge and stops short of crowding the chat",
    async () => {
      const panel = page.locator(".artifact-panel");
      const before = (await panel.boundingBox()).width;
      const grip = await page.locator(".artifact-grip").boundingBox();
      await page.mouse.move(grip.x + 5, grip.y + 300);
      await page.mouse.down();
      await page.mouse.move(grip.x - 2000, grip.y + 300, { steps: 6 });
      await page.mouse.up();
      const after = (await panel.boundingBox()).width;
      const chat = (await page.locator("main").first().boundingBox()).width;
      must(
        after > before,
        `width ${Math.round(before)} -> ${Math.round(after)}`,
      );
      must(chat >= 419, `the conversation was left ${Math.round(chat)}px`);
      return `${Math.round(before)} -> ${Math.round(after)}px, chat ${Math.round(chat)}px`;
    },
  );
  await check(
    "the More menu lists its actions, and closing the others leaves one item",
    async () => {
      await page.locator('.artifact-more button[aria-label="More"]').click();
      const items = (
        await page.locator(".artifact-menu button").allInnerTexts()
      ).map((t) => t.trim());
      must(
        JSON.stringify(items) ===
          JSON.stringify([
            "Download",
            "Pop out to a window",
            "Close this",
            "Close the others",
          ]),
        "menu: " + items.join(" | "),
      );
      await shot(page, "7-panel-menu");
      await page.getByRole("menuitem", { name: "Close the others" }).click();
      await page.waitForTimeout(200);
      must(
        (await page.locator(".artifact-rail button").count()) === 1,
        "more than one item is left",
      );
    },
  );
  await check(
    "hiding the panel leaves a Reopen button that brings it back",
    async () => {
      await page.locator('button[aria-label="Hide side panel"]').click();
      await page
        .locator(".artifact-panel")
        .waitFor({ state: "detached", timeout: 3000 });
      await page.locator(".artifact-reopen").click();
      await page.locator(".artifact-panel").waitFor({ timeout: 3000 });
    },
  );
  await check(
    "a chat shows a spinner while it runs, a tick when it finishes unseen, and neither once opened",
    async () => {
      // Events as the engine sends them, for a chat that is not on screen.
      const say = (event) =>
        app.evaluate(({ BrowserWindow }, e) => {
          for (const w of BrowserWindow.getAllWindows())
            w.webContents.send("asgard:stream", e);
        }, event);
      await page.locator("button.new-chat").click();
      const row = page.locator(".chat-row", { hasText: "UI test chat" });
      await row.waitFor({ timeout: 4000 });
      must((await row.locator(".chat-status").count()) === 0, "a mark at rest");
      await say({ sessionId, type: "stage", stage: "Thinking" });
      await row.locator(".spinner").waitFor({ timeout: 3000 });
      must((await row.locator(".chat-done").count()) === 0, "a tick too early");
      await shot(page, "7b-chat-running");
      await say({ sessionId, type: "done" });
      await row.locator(".chat-done").waitFor({ timeout: 3000 });
      must((await row.locator(".spinner").count()) === 0, "still spinning");
      await shot(page, "7c-chat-finished");
      await row.locator(".chat-link").click();
      await row
        .locator(".chat-done")
        .waitFor({ state: "detached", timeout: 3000 });
      // Finishing while it is the chat on screen leaves no tick behind.
      await say({ sessionId, type: "stage", stage: "Thinking" });
      await row.locator(".spinner").waitFor({ timeout: 3000 });
      await say({ sessionId, type: "done" });
      await row
        .locator(".spinner")
        .waitFor({ state: "detached", timeout: 3000 });
      must(
        (await row.locator(".chat-done").count()) === 0,
        "a tick on the open chat",
      );
      must(
        (await page.locator(".live-turn, .live").count()) === 0 ||
          !(await page.locator("body").innerText()).includes(
            "Saving to memory",
          ),
        "a finished turn is still shown as live",
      );
    },
  );
  await check(
    "a project is made from the side bar, filters the chats when clicked, can be pinned, and is removed without losing its chat",
    async () => {
      const list = (label) => page.locator(`.side-list[aria-label="${label}"]`);
      await page.locator('button[aria-label="New project"]').click();
      const field = page.locator(
        '.side-list input[placeholder="Project name"]',
      );
      await field.fill("Orbit Lab");
      await field.press("Enter");
      const row = page.locator(".chat-row", { hasText: "Orbit Lab" });
      await row.waitFor({ timeout: 4000 });
      // Making it opens it: the chat list is now that project's, and empty.
      const other = page.locator(".chat-row", { hasText: "UI test chat" });
      await other.waitFor({ state: "detached", timeout: 3000 });
      // A new chat made while the project is open belongs to it.
      await page.locator("button.new-chat").click();
      await page
        .locator(".chat-row", { hasText: /New (session|chat)/ })
        .first()
        .waitFor({ timeout: 4000 });
      // Clicking the project again shows every chat; clicking once more filters.
      await row.locator(".chat-link").click();
      await other.waitFor({ timeout: 3000 });
      await row.locator(".chat-link").click();
      await other.waitFor({ state: "detached", timeout: 3000 });
      await shot(page, "7d-project-open");
      await page.locator('button[aria-label="Show all chats"]').click();
      await other.waitFor({ timeout: 3000 });
      // Pinned: it moves to the Pinned section and out of Projects.
      await row.hover();
      await row.locator('button[aria-label="Pin project"]').click();
      await list("Pinned")
        .locator(".chat-row", { hasText: "Orbit Lab" })
        .waitFor({ timeout: 3000 });
      must(
        (await list("Projects")
          .locator(".chat-row", { hasText: "Orbit Lab" })
          .count()) === 0,
        "a pinned project is listed twice",
      );
      await shot(page, "7e-project-pinned");
      // Removed: the folder goes, the chat made in it stays.
      const before = await page.locator(".chats .chat-row").count();
      page.once("dialog", (d) => void d.accept());
      await row.hover();
      await row.locator('button[aria-label="Remove project"]').click();
      await row.waitFor({ state: "detached", timeout: 4000 });
      must(
        (await page.locator(".chats .chat-row").count()) === before - 1,
        "removing the project removed a chat as well",
      );
      must(
        (await page.locator(".project-filter").count()) === 0,
        "the old filter chips are back",
      );
    },
  );
  await check(
    "the memory browser opens on the tree and closes again",
    async () => {
      await page.locator(".rail-foot button", { hasText: "Memory" }).click();
      const modal = page.locator(".modal.memory");
      await modal.waitFor({ timeout: 4000 });
      const text = await modal.innerText();
      for (const folder of ["Standing rules", "Projects", "Sessions"])
        must(text.includes(folder), `the tree does not show ${folder}`);
      await shot(page, "8-memory");
      await modal.locator('button[aria-label="Close"]').click();
      await modal.waitFor({ state: "detached", timeout: 3000 });
    },
  );
  await check(
    "the usage page renders its totals from the local ledger",
    async () => {
      await page.locator(".rail-foot button", { hasText: "Usage" }).click();
      await page.locator("h1", { hasText: "Usage" }).waitFor({ timeout: 4000 });
      const metrics = await page.locator(".metrics").innerText();
      for (const label of ["Estimated spend", "Cache hit rate"])
        must(metrics.includes(label), `no ${label} among the totals`);
      await shot(page, "9-usage");
    },
  );
  await check(
    "the dark theme is applied to the document, remembered, and light comes back",
    async () => {
      await page.locator(".rail-foot button", { hasText: "Settings" }).click();
      await page.locator("h1", { hasText: "Settings" }).waitFor();
      await page
        .locator(".settings-tabs button", { hasText: "Appearance" })
        .click();
      const pick = (name) =>
        page.locator(".theme-picker button", { hasText: name }).click();
      const state = () =>
        page.evaluate(() => ({
          applied: document.documentElement.dataset.theme,
          stored: localStorage.getItem("asgard:theme"),
          // The palette is custom properties on the root; the surface colour
          // is the one every card is painted with.
          ground: getComputedStyle(document.documentElement)
            .getPropertyValue("--surface")
            .trim(),
        }));
      await pick("light");
      const light = await state();
      await pick("dark");
      const dark = await state();
      must(dark.applied === "dark", `data-theme is ${dark.applied}`);
      must(dark.stored === "dark", `stored theme is ${dark.stored}`);
      must(
        dark.ground !== light.ground,
        `the surface colour did not change (${dark.ground})`,
      );
      await shot(page, "10-dark");
      await pick("light");
      must((await state()).applied === "light", "light did not come back");
      return `${light.ground} -> ${dark.ground}`;
    },
  );
  await check(
    "the Notifications card generates a long random topic and leaves the phone off",
    async () => {
      const card = page.locator(".page .card", {
        has: page.locator("h3", { hasText: "Notifications" }),
      });
      await card.waitFor({ timeout: 4000 });
      const phone = card.getByLabel(
        "Also send them to my phone and other devices",
      );
      must(!(await phone.isChecked()), "the phone channel is on by default");
      const topic = card.getByLabel("Topic");
      must((await topic.inputValue()) === "", "a topic is already set");
      await card.getByRole("button", { name: "Generate a topic" }).click();
      const made = await topic.inputValue();
      must(/^asgard-[a-z0-9]{24}$/.test(made), `generated topic: ${made}`);
      await shot(page, "11-notifications");
      return made.slice(0, 10) + "…";
    },
  );
  await check("the page raised no errors of its own", async () =>
    must(errors.length === 0, errors.slice(0, 3).join(" | ")),
  );
} catch (e) {
  failed++;
  results.push(
    "FAIL  the run stopped early\n      " + String(e?.stack ?? e).slice(0, 600),
  );
} finally {
  await quit();
  rmSync(profile, { recursive: true, force: true });
}
console.log(results.join("\n"));
console.log(
  `\n${results.length - failed} of ${results.length} checks passed. Skill graph: ${graph}. Screenshots: work/ui-shots/`,
);
process.exit(failed ? 1 : 0);
