import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { docDrift } from "../src/main/docgarden";

function tree(git: boolean) {
  const repo = mkdtempSync(join(tmpdir(), "asgard-ignore-"));
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  };
  put("src/main/thing.ts", "export const KEEP_ROUNDS = 4;\n");
  put(
    "AGENTS.md",
    "# Map\nBuilds land in `outputs/installer/`. Reports go to `outputs/reports/`. See `src/main/thing.ts` and `src/main/gone.ts`.\n",
  );
  put(".gitignore", "outputs/installer/\n");
  if (git) {
    const run = (...a: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], {
        cwd: repo,
        encoding: "utf8",
      });
    run("init", "-q", "-b", "main");
    run("add", "-A");
    run("commit", "-q", "-m", "init");
  }
  return repo;
}
test("a path git ignores is not drift when it is absent, and every other missing path still is", () => {
  // A fresh worktree: the ignored build folder was never created.
  const found = docDrift(tree(true))
    .filter((d) => d.kind === "dead-path")
    .map((d) => d.detail)
    .sort();
  assert.deepEqual(found, ["outputs/reports/", "src/main/gone.ts"]);
});
test("outside a git repository nothing is ignored, so a missing path is reported as before", () => {
  const found = docDrift(tree(false))
    .filter((d) => d.kind === "dead-path")
    .map((d) => d.detail)
    .sort();
  assert.deepEqual(found, [
    "outputs/installer/",
    "outputs/reports/",
    "src/main/gone.ts",
  ]);
});
