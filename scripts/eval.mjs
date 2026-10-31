import { build } from "esbuild";
import { execFileSync, spawnSync } from "node:child_process";
await build({
  entryPoints: ["evals/run.ts"],
  outfile: "work/evals-run.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  // playwright-core is loaded on demand by the Browserbase fetcher and is not
  // bundleable; build.mjs and test.mjs already exclude it. This script did
  // not, so the eval had been failing at the bundle step since that landed.
  external: ["better-sqlite3", "playwright-core"],
});
const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
// A live run needs the key, and the cleanest place for it is the login
// keychain rather than the environment, a dotfile or a command line that ends
// up in a transcript:
//   security add-generic-password -a "$USER" -s asgard-eval-anthropic -w
// (prompts for the value; nothing is echoed). The value is read here and
// handed to the child only; it is never printed.
if (process.argv.includes("--live") && !env.ANTHROPIC_API_KEY) {
  try {
    env.ANTHROPIC_API_KEY = execFileSync(
      "/usr/bin/security",
      ["find-generic-password", "-s", "asgard-eval-anthropic", "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    /* run.ts says what is missing */
  }
}
const result = spawnSync(
  "node_modules/.bin/electron",
  ["work/evals-run.cjs", ...process.argv.slice(2)],
  { stdio: "inherit", env },
);
process.exit(result.status ?? 1);
