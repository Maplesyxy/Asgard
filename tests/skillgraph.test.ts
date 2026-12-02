import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunResult, RunSpec } from "../src/main/executor";
import { SkillGraph } from "../src/main/skillgraph";

function graphDir() {
  const dir = mkdtempSync(join(tmpdir(), "asgard-graph-"));
  mkdirSync(join(dir, "tools"), { recursive: true });
  mkdirSync(join(dir, ".venv/bin"), { recursive: true });
  writeFileSync(join(dir, "tools/query.py"), "# stub\n");
  writeFileSync(join(dir, ".venv/bin/python"), "");
  return dir;
}
const answer: RunResult = {
  exitCode: 0,
  stdout: '[{"id":"a","full_name":"octo/cat"}]\n',
  stderr: "",
  timedOut: false,
  truncated: false,
  durationMs: 1,
  workspace: "",
  backend: "sandbox-exec",
};

test("the first skill-graph query may fetch the embedding model, and later ones run offline", async () => {
  const dir = graphDir();
  const specs: RunSpec[] = [];
  const graph = new SkillGraph(
    () => dir,
    async (spec) => {
      specs.push(spec);
      return answer;
    },
    () => ({ path: "", network: true }),
  );
  assert.equal(graph.modelCached(), false);
  await graph.query("anything");
  assert.equal(specs[0].network, true, "nothing on disk yet: it must fetch");
  assert.match(
    specs[0].command,
    new RegExp(`^FASTEMBED_CACHE_PATH='${dir}/\\.cache/fastembed' '`),
  );
  // What the library leaves behind once the model is down.
  mkdirSync(join(dir, ".cache/fastembed/models--stub"), { recursive: true });
  assert.equal(graph.modelCached(), true);
  await graph.query("anything");
  assert.equal(specs[1].network, false, "the model is on disk: stay offline");
});

test("a skill-graph query with no model on disk and no network is refused before anything runs", async () => {
  const dir = graphDir();
  let ran = 0;
  const graph = new SkillGraph(
    () => dir,
    async () => {
      ran++;
      return answer;
    },
    () => ({ path: "", network: false }),
  );
  await assert.rejects(
    () => graph.query("anything"),
    /embedding model is not downloaded yet/,
  );
  assert.equal(ran, 0);
});
