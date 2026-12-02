import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ANCHOR_FLOOR,
  condense,
  identifiers,
  template,
  tokenEstimate,
} from "../src/main/condense";
import { Store } from "../src/main/store";
import { SettingsStore } from "../src/main/settings";
import { Engine } from "../src/main/engine";
import { Executor } from "../src/main/executor";
import { ModelReply, ModelRequest, Transport } from "../src/main/providers";
import { DEFAULT_SETTINGS, SendRequest } from "../src/shared/types";
import { join } from "node:path";
import { tmpdir } from "node:os";

// --- fixtures, in the shape of the outputs they stand for --------------------
const lines = (n: number, f: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => f(i)).join("\n");
const pytest =
  "============================= test session starts ==============================\n" +
  "platform darwin -- Python 3.12.4, pytest-8.3.2\n" +
  "collected 303 items\n\n" +
  lines(
    300,
    (i) =>
      `tests/test_module_${i % 17}.py::test_case_${i} PASSED  [${Math.round((i / 300) * 100)}%]`,
  ) +
  "\ntests/test_auth.py::test_token_refresh FAILED\n" +
  "tests/test_auth.py::test_expired_session FAILED\n" +
  "tests/test_billing.py::test_rounding FAILED\n\n" +
  "=================================== FAILURES ===================================\n" +
  "____________________________ test_token_refresh _______________________________\n" +
  "tests/test_auth.py:142: in test_token_refresh\n" +
  "    assert refreshed.token != stale.token\n" +
  "E   AssertionError: assert 'abc' != 'abc'\n" +
  "____________________________ test_rounding ____________________________________\n" +
  "tests/test_billing.py:88: in test_rounding\n" +
  "    assert round_half_up(2.675, 2) == 2.68\n" +
  "E   assert 2.67 == 2.68\n" +
  "=========================== short test summary info ============================\n" +
  "FAILED tests/test_auth.py::test_token_refresh - AssertionError\n" +
  "FAILED tests/test_auth.py::test_expired_session - TimeoutError\n" +
  "FAILED tests/test_billing.py::test_rounding - assert 2.67 == 2.68\n" +
  "========================= 3 failed, 300 passed in 41.20s =======================";
const cargo =
  lines(
    200,
    (i) =>
      `   Compiling crate_${i} v1.${i % 9}.${i % 4} (/Users/dev/proj/vendor/crate_${i})`,
  ) +
  "\nwarning: unused variable: `count`\n" +
  "  --> src/lib.rs:17:9\n" +
  "error[E0308]: mismatched types\n" +
  "  --> src/main.rs:42:18\n" +
  "   |\n" +
  '42 |     let n: u32 = "seven";\n' +
  "   |                  ^^^^^^^ expected `u32`, found `&str`\n" +
  "error: could not compile `proj` due to previous error; 1 warning emitted";
const docker =
  lines(
    500,
    (i) =>
      `2026-12-01T10:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.${String(i % 1000).padStart(3, "0")}Z INFO  request id=${(i * 2654435761).toString(16)} GET /api/items took ${(i % 90) + 3}ms`,
  ) +
  "\n2026-12-01T10:08:21.004Z ERROR connection refused: upstream db-primary:5432 (attempt 3/3)\n" +
  lines(
    40,
    (i) =>
      `2026-12-01T10:08:${22 + (i % 30)}.000Z INFO  request id=${(i * 97).toString(16)}00 GET /api/items took 7ms`,
  );
const VERBS = ["fix", "feat", "chore", "docs", "refactor", "perf", "test"];
const AREAS = [
  "pool",
  "engine",
  "store",
  "ui",
  "executor",
  "settings",
  "renderer",
  "evals",
  "docs",
  "context",
  "web",
];
const WHAT = [
  "failover on a limit",
  "sticky session per model",
  "cached prefix order",
  "stale results cleared",
  "consent for commands",
  "private memory routing",
  "strain note",
  "digest by rules",
  "headless port",
  "reviewer checks",
  "installer build",
  "doc gardening",
  "project scoping",
];
const gitlog = lines(200, (i) => {
  const sha = (0x1a2b3c4d5 + i * 0x9e3779b9)
    .toString(16)
    .padStart(9, "0")
    .slice(0, 9);
  return `${sha} ${VERBS[i % 7]}(${AREAS[i % 11]}): ${WHAT[i % 13]}`;
});
const table =
  "NAME                         READY   STATUS    RESTARTS   AGE\n" +
  lines(
    58,
    (i) =>
      `svc-${["api", "web", "worker", "cron"][i % 4]}-${(i * 7919).toString(36)}   1/1     Running   0          ${i + 1}d`,
  );

test("condense: a test run keeps every failure and the summary and drops the passes", () => {
  const c = condense(pytest, { command: "pytest -q", limit: 2000 });
  assert.ok(
    c.applied.includes("collapse") || c.applied.includes("relevance"),
    c.applied.join(),
  );
  assert.ok(
    c.after < c.before * 0.3,
    `expected a 70% cut, got ${c.before} -> ${c.after}`,
  );
  for (const must of [
    "test_token_refresh FAILED",
    "test_expired_session FAILED",
    "test_rounding FAILED",
    "tests/test_auth.py:142",
    "E   AssertionError",
    "3 failed, 300 passed",
  ])
    assert.ok(c.text.includes(must), "kept: " + must);
  assert.ok(
    !/PASSED\s+\[1%\][\s\S]*PASSED\s+\[2%\][\s\S]*PASSED\s+\[3%\]/.test(c.text),
    "passes are not kept one by one",
  );
});
test("condense: a noisy build keeps the error, its location and the warning", () => {
  const c = condense(cargo, { command: "cargo build", limit: 1500 });
  assert.ok(c.after < c.before * 0.2, `${c.before} -> ${c.after}`);
  for (const must of [
    "error[E0308]",
    "src/main.rs:42:18",
    "expected `u32`, found `&str`",
    "warning: unused variable",
    "src/lib.rs:17:9",
    "could not compile",
  ])
    assert.ok(c.text.includes(must), "kept: " + must);
  // The compiling lines share a template and collapse to one with a count.
  assert.match(c.text, /\[×\d+ similar\]\s+Compiling crate_0 /);
});
test("condense: timestamped logs collapse by template and the one ERROR survives", () => {
  const c = condense(docker, { command: "docker logs api", limit: 2000 });
  assert.ok(c.after < c.before * 0.1, `${c.before} -> ${c.after}`);
  assert.ok(
    c.text.includes("ERROR connection refused: upstream db-primary:5432"),
  );
  assert.match(c.text, /\[×\d+ similar\]/);
  assert.ok(
    c.anchors === null || c.anchors >= ANCHOR_FLOOR,
    `anchors ${c.anchors}`,
  );
});
test("condense: identifiers dropped with their lines ride along in the factsheet, capped", () => {
  const c = condense(gitlog, { command: "git log --oneline", limit: 600 });
  assert.ok(c.applied.includes("relevance"));
  assert.ok(c.applied.includes("factsheet"));
  assert.ok(c.ids.length > 0 && c.ids.length <= 16, String(c.ids.length));
  assert.match(c.text, /ids_preserved: [0-9a-f]{9}/);
  for (const id of c.ids) assert.match(id, /^[0-9a-f]{9}$/);
  // Head and tail are always kept.
  assert.ok(c.text.startsWith(gitlog.split("\n")[0]));
  assert.ok(c.text.includes(gitlog.split("\n")[199]));
});
test("condense: the net-win gate passes small and incompressible outputs through untouched", () => {
  for (const t of [
    "ok\n",
    "exit 0",
    lines(8, (i) => `${WHAT[i]} looked fine`),
  ]) {
    const c = condense(t, { limit: 2000 });
    assert.equal(c.text, t);
    assert.deepEqual(c.applied, []);
  }
  // A dense table with no repeats and under the limit: nothing to remove.
  const c = condense(table, { command: "kubectl get pods", limit: 4000 });
  assert.equal(c.text, table);
  assert.deepEqual(c.applied, []);
});
test("condense: the same output twice is a marker; a near-identical one is the marker plus the lines that changed", () => {
  const again = condense(pytest, {
    command: "pytest",
    prior: [cargo, pytest],
    limit: 2000,
  });
  assert.deepEqual(again.applied, ["duplicate"]);
  assert.match(
    again.text,
    /identical to the output of an earlier command this turn \(2 of 2\)/,
  );
  assert.ok(again.after < 40);
  const fixed = pytest.replace(
    "FAILED tests/test_billing.py::test_rounding - assert 2.67 == 2.68",
    "PASSED tests/test_billing.py::test_rounding",
  );
  const near = condense(fixed, {
    command: "pytest",
    prior: [pytest],
    limit: 2000,
  });
  assert.ok(near.applied.includes("near-duplicate"), near.applied.join());
  assert.match(
    near.text,
    /near-identical[\s\S]*PASSED tests\/test_billing\.py::test_rounding/,
  );
  assert.ok(
    !near.text.includes("test_case_150 PASSED"),
    "unchanged lines are not repeated",
  );
  // The window is the last sixteen outputs; older ones do not match.
  const old = condense(pytest, {
    command: "pytest",
    prior: [pytest, ...Array(16).fill(cargo)],
    limit: 2000,
  });
  assert.ok(!old.applied.includes("duplicate"));
});
test("condense: the same input always gives the same bytes", () => {
  const a = condense(docker, { command: "docker logs", limit: 1500 });
  const b = condense(docker, { command: "docker logs", limit: 1500 });
  assert.equal(a.text, b.text);
});
test("tokenEstimate: dense output counts near two characters a token, prose near four", () => {
  const dense = JSON.stringify({
    ids: Array.from(
      { length: 40 },
      (_, i) => `a1b2c3d4-${i}-${(i * 7919).toString(16)}`,
    ),
  });
  const prose =
    "The quick brown fox jumps over the lazy dog and keeps on running through the quiet meadow until evening comes. ".repeat(
      6,
    );
  assert.ok(tokenEstimate(dense) > dense.length / 2.6, "dense undercounted");
  assert.ok(tokenEstimate(prose) < prose.length / 3.2, "prose overcounted");
  assert.equal(tokenEstimate(""), 0);
});
test("template and identifiers: variable parts fold, hashes and versions are recognised", () => {
  assert.equal(
    template("2026-12-01T10:08:21.004Z INFO req 7f3a9c1e took 12ms"),
    "⟨ts⟩ INFO req ⟨hex⟩ took ⟨n⟩",
  );
  assert.equal(template("Compiling foo v1.2.3"), "Compiling foo v⟨n⟩");
  const ids = identifiers(
    "commit 9f8e7d6c5b fixed PROJ-1234 in v2.3.1 build 123456789 and deadbeef00",
    "nothing kept",
  );
  assert.deepEqual(ids.slice(0, 2), ["9f8e7d6c5b", "deadbeef00"]);
  assert.ok(
    ids.includes("v2.3.1") &&
      ids.includes("PROJ-1234") &&
      ids.includes("123456789"),
  );
  assert.deepEqual(identifiers("v2.3.1 is here", "we kept v2.3.1"), []);
});

// --- through the engine ------------------------------------------------------
const secure = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (b: Buffer) => b.toString(),
};
function rig(responses: Partial<ModelReply>[]) {
  const store = new Store(":memory:");
  const settings = new SettingsStore(store, secure);
  settings.save(
    {
      ...DEFAULT_SETTINGS,
      execution: true,
      executionScope: "home",
      workspaceDir: "/Users/test/project",
      allowedCommands: ["pytest", "cargo"],
      skillGraphDir: join(tmpdir(), "asgard-no-such-skill-graph"),
    },
    { anthropic: "k" },
  );
  const requests: ModelRequest[] = [];
  const transport: Transport = {
    async complete(req) {
      const { onDelta, signal, ...rest } = req;
      requests.push({
        ...structuredClone(rest),
        onDelta,
        signal,
      } as ModelRequest);
      const r = responses.shift();
      if (!r) throw new Error("No mock response");
      const merged = {
        text: "Done.",
        toolCalls: [] as { id: string; name: string; input: unknown }[],
        input: 100,
        cached: 0,
        cacheWrite: 0,
        output: 20,
        model: "claude-sonnet-5",
        ...r,
      };
      return {
        ...merged,
        wire: {
          role: "assistant",
          content: [
            ...(merged.text.trim()
              ? [{ type: "text", text: merged.text }]
              : []),
            ...merged.toolCalls.map((tc) => ({
              type: "tool_use",
              id: tc.id,
              name: tc.name,
              input: tc.input,
            })),
          ],
        },
      };
    },
  };
  const engine = new Engine(store, settings, transport);
  return { store, settings, requests, engine };
}
const send = (id: string): SendRequest => ({
  sessionId: id,
  text: "run the tests twice",
  route: "auto",
  deepResearch: false,
  branching: true,
  meshing: true,
  autoLoop: false,
  auto: false,
  highStakes: false,
  checks: { format: "text", requiredText: [] },
  attachmentIds: [],
});
test("a command's output is condensed before the orchestrator sees it, the original is filed, and a repeat is a marker", async () => {
  const { store, engine, requests } = rig([
    {
      text: "Running the suite.",
      toolCalls: [
        {
          id: "r1",
          name: "run",
          input: { command: "pytest -q", purpose: "see what fails" },
        },
      ],
    },
    {
      text: "Once more to confirm.",
      toolCalls: [
        {
          id: "r2",
          name: "run",
          input: { command: "pytest -q", purpose: "confirm" },
        },
      ],
    },
    { text: "Three failures, same both times." },
  ]);
  engine.executor = {
    available: () => true,
    workspace: () => "/tmp/asgard-run-fake",
    discard: () => {},
    node: () => null,
    killAll: () => {},
    run: async () => ({
      exitCode: 1,
      stdout: pytest,
      stderr: "",
      timedOut: false,
      truncated: false,
      durationMs: 1,
      workspace: "/tmp/asgard-run-fake",
      backend: "sandbox-exec" as const,
    }),
  } as unknown as Executor;
  const s = store.newSession("", false);
  const reply = await engine.send(send(s.id));
  assert.match(reply.messages.at(-1)!.content, /Three failures/);
  const toolResult = (round: number, id: string) => {
    for (const m of requests[round].messages as { content: unknown }[]) {
      if (!Array.isArray(m.content)) continue;
      for (const block of m.content as {
        type?: string;
        tool_use_id?: string;
        content?: string;
      }[])
        if (block.type === "tool_result" && block.tool_use_id === id)
          return JSON.parse(block.content ?? "");
    }
    assert.fail("the tool result for " + id + " was sent in round " + round);
  };
  const first = toolResult(1, "r1") as {
    stdout: string;
    condensed?: {
      rules: string[];
      before: number;
      after: number;
      original: string;
    };
  };
  assert.ok(first.condensed, "the first run was condensed");
  assert.ok(first.condensed!.after < first.condensed!.before * 0.3);
  assert.ok(first.stdout.includes("3 failed, 300 passed"));
  assert.ok(!first.stdout.includes("test_case_150 PASSED"));
  // The original is one tree_read away, filed as the engine files every sidechain.
  assert.equal(
    store.read(first.condensed!.original).content,
    "--- stdout ---\n" + pytest,
  );
  const second = toolResult(2, "r2") as {
    stdout: string;
    condensed?: { rules: string[] };
  };
  assert.deepEqual(second.condensed?.rules, ["duplicate"]);
  assert.match(
    second.stdout,
    /identical to the output of an earlier command this turn/,
  );
  store.close();
});
