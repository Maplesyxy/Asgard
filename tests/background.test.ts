import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCAL_PAGE, PROCESS, SHOW_PAGE } from "../src/main/engine";
import { Executor } from "../src/main/executor";
import { ConsentRequest } from "../src/shared/types";
import { fixture, req } from "./core.test";

// A process that outlives the command that started it, and a window for a
// page it serves. The executor tests run real processes under the sandbox.

const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
const until = async (ok: () => boolean | Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ok()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

test("a background server outlives the command that started it, answers from outside the sandbox, and is gone when stopped", async () => {
  const executor = new Executor();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "asgard-bg-")));
  writeFileSync(join(dir, "index.html"), "<h1>deck</h1>");
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/index.html`;
  const reach = () =>
    fetch(url)
      .then((r) => r.text())
      .catch(() => "");
  try {
    const p = await executor.start({
      command: `python3 -m http.server ${port} --bind 127.0.0.1`,
      owner: "chat-a",
      scope: "full",
      cwd: dir,
      network: true,
    });
    assert.equal(p.running, true);
    assert.match(p.id, /^bg-/);
    // Reached the way the window reaches it: from this process, not from
    // inside the sandbox.
    assert.ok(await until(async () => (await reach()).includes("deck")));
    assert.deepEqual(
      executor.processes("chat-a").map((x) => x.id),
      [p.id],
    );
    assert.deepEqual(executor.processes("chat-b"), []);
    assert.equal(executor.stop(p.id), true);
    assert.ok(await until(() => !executor.processes()[0].running));
    assert.equal(await reach(), "", "nothing answers once it is stopped");
    assert.equal(executor.stop("bg-nope"), false);
  } finally {
    executor.stopBackground();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a background process that dies at once is reported as exited, with its output and exit code", async () => {
  const executor = new Executor();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "asgard-bg-")));
  try {
    const p = await executor.start({
      command: "echo could not bind; exit 3",
      owner: "chat-a",
      scope: "full",
      cwd: dir,
    });
    assert.equal(p.running, false);
    assert.equal(p.exitCode, 3);
    assert.match(p.output, /could not bind/);
    assert.match(executor.logs(p.id) ?? "", /could not bind/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the isolated sandbox starts no background process, and the count is capped", async () => {
  const executor = new Executor();
  await assert.rejects(
    executor.start({ command: "sleep 30", owner: "a" }),
    /home or full-disk scope/,
  );
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "asgard-bg-")));
  try {
    for (let i = 0; i < 4; i++)
      await executor.start(
        { command: "sleep 30", owner: "a", scope: "full", cwd: dir },
        50,
      );
    await assert.rejects(
      executor.start(
        { command: "sleep 30", owner: "a", scope: "full", cwd: dir },
        50,
      ),
      /already running/,
    );
    executor.stopBackground();
    assert.ok(await until(() => executor.processes().every((p) => !p.running)));
  } finally {
    executor.stopBackground();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Commands on, home scope, and an approval that is recorded and answered. */
function ready(answer: boolean | "always" = true) {
  const f = fixture([{ text: "ok" }]);
  f.settings.save(
    {
      ...f.settings.get(),
      execution: true,
      executionScope: "home",
      workspaceDir: "",
    },
    {},
  );
  const asked: ConsentRequest[] = [];
  f.engine.approve = async (r) => {
    asked.push(r);
    return answer;
  };
  return { ...f, asked };
}

test("run with background asks like any command, says it keeps running, and returns an id the process tool lists, reads and stops for that chat only", async () => {
  const { store, engine, asked } = ready();
  const a = store.newSession("", false),
    b = store.newSession("", false);
  try {
    const out = await engine.runCommand(
      a,
      {
        command: "echo up; sleep 30",
        purpose: "serve the deck",
        background: true,
      },
      false,
    );
    assert.equal(asked.length, 1);
    assert.equal(asked[0].kind, "run-command");
    assert.match(asked[0].detail, /keeps running after the reply/);
    const r = out.result as { background: boolean; id: string; note: string };
    assert.equal(r.background, true);
    assert.match(r.note, /not proof it works/);
    assert.ok(
      !("exitCode" in r),
      "a running process has no exit code to gate on",
    );
    const listed = engine.processTool(a, { action: "list" }) as {
      processes: { id: string; running: boolean }[];
    };
    assert.deepEqual(
      listed.processes.map((p) => [p.id, p.running]),
      [[r.id, true]],
    );
    const logs = engine.processTool(a, { action: "logs", id: r.id }) as {
      output: string;
    };
    assert.match(logs.output, /up/);
    // Another chat neither sees it nor can stop it.
    assert.deepEqual(engine.processTool(b, { action: "list" }), {
      processes: [],
    });
    assert.throws(
      () => engine.processTool(b, { action: "stop", id: r.id }),
      /No background process/,
    );
    assert.deepEqual(engine.processTool(a, { action: "stop", id: r.id }), {
      stopped: r.id,
    });
    assert.ok(await until(() => !engine.executor.processes(a.id)[0].running));
  } finally {
    engine.executor.stopBackground();
    store.close();
  }
});

test("a background command that fails at once comes back as a failed command, and a declined one never starts", async () => {
  const { store, engine } = ready();
  const s = store.newSession("", false);
  const out = await engine.runCommand(
    s,
    {
      command: "echo no such deck >&2; exit 2",
      purpose: "serve",
      background: true,
    },
    false,
  );
  const r = out.result as { exitCode: number; stdout: string };
  assert.equal(r.exitCode, 2);
  assert.match(r.stdout, /no such deck/);
  engine.approve = async () => false;
  const no = await engine.runCommand(
    store.newSession("", false),
    { command: "sleep 30", purpose: "serve", background: true },
    false,
  );
  assert.equal((no.result as { refused: boolean }).refused, true);
  assert.deepEqual(
    engine.executor.processes().filter((p) => p.running),
    [],
  );
  store.close();
});

test("show_page opens only a local address, asks before the first window in a conversation, and a no opens nothing", async () => {
  for (const ok of [
    "http://localhost:8799/",
    "http://127.0.0.1:8799/deck/index.html?theme=dark",
    "http://localhost:3000",
  ])
    assert.ok(LOCAL_PAGE.test(ok), ok);
  for (const bad of [
    "https://example.com/",
    "http://localhost/",
    "http://localhost.evil.com:80/",
    "http://127.0.0.1.evil.com:8080/",
    "http://192.168.1.4:8080/",
    "file:///etc/passwd",
    "http://localhost:8799/ http://evil.com",
    "javascript:alert(1)",
  ])
    assert.ok(!LOCAL_PAGE.test(bad), bad);
  const { store, engine, asked } = ready("always");
  const s = store.newSession("", false);
  const shown: string[] = [];
  engine.showPage = ({ url }) => void shown.push(url);
  await assert.rejects(
    engine.showPageTool(s, { url: "https://example.com/", title: "Site" }),
    /only a page served from this computer/,
  );
  assert.equal(asked.length, 0, "a refused address is not put to the user");
  const first = await engine.showPageTool(s, {
    url: "http://localhost:8799/",
    title: "Footer choices",
  });
  assert.equal((first as { shown: boolean }).shown, true);
  assert.match((first as { note: string }).note, /cannot see it/);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, "show-page");
  assert.match(asked[0].detail, /http:\/\/localhost:8799\//);
  // "Always" covers the rest of this conversation, and no other.
  await engine.showPageTool(s, {
    url: "http://localhost:8799/two",
    title: "Two",
  });
  assert.equal(asked.length, 1);
  engine.approve = async (r) => {
    asked.push(r);
    return false;
  };
  const declined = await engine.showPageTool(store.newSession("", false), {
    url: "http://localhost:8799/",
    title: "Other chat",
  });
  assert.equal((declined as { refused: boolean }).refused, true);
  assert.equal(asked.length, 2);
  assert.deepEqual(shown, [
    "http://localhost:8799/",
    "http://localhost:8799/two",
  ]);
  store.close();
});

test("the process and show_page tools are offered only where commands run on the user's files, and show_page only where there is a window", async () => {
  const names = async (scope: "home" | "isolated", window: boolean) => {
    const { store, engine, settings, requests } = ready();
    settings.save({ ...settings.get(), executionScope: scope }, {});
    if (window) engine.showPage = () => {};
    await engine.send(req(store.newSession("", false).id));
    store.close();
    return (requests.at(-1)!.tools ?? []).map((t) => t.name);
  };
  const withWindow = await names("home", true);
  assert.ok(
    withWindow.includes(PROCESS.name) && withWindow.includes(SHOW_PAGE.name),
  );
  const noWindow = await names("home", false);
  assert.ok(
    noWindow.includes(PROCESS.name) && !noWindow.includes(SHOW_PAGE.name),
  );
  const isolated = await names("isolated", true);
  assert.ok(
    !isolated.includes(PROCESS.name) && !isolated.includes(SHOW_PAGE.name),
  );
});
