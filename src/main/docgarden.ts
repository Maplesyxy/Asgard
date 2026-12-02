import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
/**
 * Doc gardening, the part that needs no model: find where the knowledge base
 * has stopped describing the code.
 *
 * `docs/` is the system of record, and a record nobody tends rots quietly:
 * a function is renamed, a file moves, a module is rewritten, and the page
 * that explains it goes on saying what used to be true. An agent that trusts
 * that page is worse off than one with no page. So the drift is looked for
 * on a schedule, and only when there is some does a model get involved --
 * the improver is handed the list and proposes a fix to the docs alone.
 *
 * Three kinds of drift can be found without understanding anything:
 *
 * - a path in backticks that no longer exists;
 * - a code name in backticks (`Engine.clearStaleResults`, `CLEAR_STEP`) that
 *   appears nowhere in the source any more;
 * - a design doc whose code changed after the date its front matter says it
 *   was last read against that code.
 *
 * None of these proves a doc is wrong, and their absence does not prove it
 * right: a paragraph can describe behaviour that changed without naming
 * anything that moved. The third kind is what catches that, by sending a
 * reader back whenever the code under a doc has moved on.
 *
 * Execution plans, active or completed, are left alone. They are logs: what
 * they say was true when it was written, and a note from October naming a
 * function that has since gone is a record, not an error. The debt tracker
 * beside them is kept current and is scanned.
 */
export interface Drift {
  doc: string;
  kind: "dead-path" | "dead-name" | "code-newer";
  detail: string;
}
const SOURCE_DIRS = ["src", "tests", "evals", "scripts"];
/** The rules kept beside the code they govern, one short file per folder. */
export const NESTED_AGENTS = [
  "src/main/AGENTS.md",
  "src/renderer/AGENTS.md",
  "src/shared/AGENTS.md",
  "tests/AGENTS.md",
];
const PATH_RE = /^(?:src|tests|evals|scripts|docs|assets|outputs)\/[\w./@-]+$/;
// camelCase with an inner capital, or CONSTANT_CASE with an underscore:
// shapes prose does not produce and code does.
const NAME_RE =
  /^(?:[A-Za-z_]\w*\.)?((?:[a-z]+[A-Z]\w*)|(?:[A-Z][A-Z0-9]*_[A-Z0-9_]+)|(?:[A-Z][a-z]+[A-Z]\w*))(?:\(\))?$/;
function walk(dir: string, keep: (f: string) => boolean, out: string[] = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "node_modules" && name !== "generated") walk(p, keep, out);
    } else if (keep(p)) out.push(p);
  }
  return out;
}
/**
 * What a design doc says about itself, in the lines between the opening and
 * closing `---`: the code it covers (files, or folders ending in a slash) and
 * the day it was last read against that code.
 */
export function frontMatter(text: string): {
  reviewed: string;
  covers: string[];
} {
  const end = text.startsWith("---\n") ? text.indexOf("\n---\n", 4) : -1;
  const lines = end < 0 ? [] : text.slice(4, end).split("\n");
  const value = (key: string) =>
    lines
      .find((l) => l.startsWith(key + ": "))
      ?.slice(key.length + 2)
      .trim() ?? "";
  return {
    reviewed: value("reviewed"),
    covers: value("covers")
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean),
  };
}
/** The documents that are meant to be true now. */
export function livingDocs(repo: string) {
  return [
    ...["AGENTS.md", "ARCHITECTURE.md", ...NESTED_AGENTS].filter((f) =>
      existsSync(join(repo, f)),
    ),
    ...walk(join(repo, "docs"), (f) => f.endsWith(".md"))
      .map((f) => f.slice(repo.length + 1))
      .filter(
        (f) =>
          !f.startsWith(join("docs", "exec-plans", "active")) &&
          !f.startsWith(join("docs", "exec-plans", "completed")),
      ),
  ];
}
/** When a file last changed: its last commit, or its mtime when it has uncommitted edits. */
function lastChanged(repo: string, file: string): string | null {
  const full = join(repo, file);
  if (!existsSync(full)) return null;
  const dirty = spawnSync("git", ["status", "--porcelain", "--", file], {
    cwd: repo,
    encoding: "utf8",
  });
  if (dirty.status === 0 && !dirty.stdout.trim()) {
    const log = spawnSync("git", ["log", "-1", "--format=%cs", "--", file], {
      cwd: repo,
      encoding: "utf8",
    });
    if (log.status === 0 && /^\d{4}-\d{2}-\d{2}/.test(log.stdout.trim()))
      return log.stdout.trim().slice(0, 10);
  }
  // Local calendar day, to compare with a date a person wrote in the index.
  const m = statSync(full).mtime;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${m.getFullYear()}-${pad(m.getMonth() + 1)}-${pad(m.getDate())}`;
}
/**
 * Whether git ignores a path. A doc may rightly name a place that only
 * exists once something has been built (`outputs/installer/`): it is absent
 * from a fresh clone or worktree, and that is not drift. Outside a git
 * repository nothing is ignored, so a missing path is reported as before.
 */
function gitIgnores(repo: string, path: string) {
  const r = spawnSync("git", ["check-ignore", "-q", "--", path], {
    cwd: repo,
    encoding: "utf8",
  });
  return r.status === 0;
}
export function docDrift(repo: string): Drift[] {
  const out: Drift[] = [];
  const source = SOURCE_DIRS.flatMap((d) =>
    walk(join(repo, d), (f) => /\.(ts|tsx|mjs|cjs|js|json)$/.test(f)),
  )
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  const has = (name: string) =>
    new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(source);
  for (const doc of livingDocs(repo)) {
    const text = readFileSync(join(repo, doc), "utf8");
    const seen = new Set<string>();
    for (const m of text.matchAll(/`([^`\n]{3,120})`/g)) {
      const token = m[1].trim();
      if (seen.has(token)) continue;
      seen.add(token);
      if (PATH_RE.test(token)) {
        // A path with a wildcard or a placeholder names a pattern, not a file.
        if (/[*<>{}]|YYYY|\.\.\./.test(token)) continue;
        if (
          !existsSync(join(repo, token.replace(/\/$/, ""))) &&
          !gitIgnores(repo, token)
        )
          out.push({ doc, kind: "dead-path", detail: token });
        continue;
      }
      const name = NAME_RE.exec(token)?.[1];
      if (name && name.length >= 6 && !has(name))
        out.push({ doc, kind: "dead-name", detail: token });
    }
  }
  // Design docs whose code moved on after they were last read against it.
  // Each doc says in its own front matter what it covers and when it was
  // last reviewed; the index is generated from the same lines, so there is
  // one place to change.
  const designDir = join(repo, "docs", "design-docs");
  if (existsSync(designDir))
    for (const file of readdirSync(designDir).sort()) {
      if (!file.endsWith(".md") || file === "index.md") continue;
      const doc = join("docs", "design-docs", file);
      const { reviewed, covers } = frontMatter(
        readFileSync(join(repo, doc), "utf8"),
      );
      if (!reviewed || !/^\d{4}-\d{2}-\d{2}$/.test(reviewed)) continue;
      const newer = covers
        .map((f) => ({ f, at: lastChanged(repo, f.replace(/\/$/, "")) }))
        .filter((x) => x.at !== null && x.at > reviewed);
      if (newer.length)
        out.push({
          doc,
          kind: "code-newer",
          detail: `reviewed ${reviewed}; changed since: ${newer.map((x) => `${x.f} (${x.at})`).join(", ")}`,
        });
    }
  return out;
}
/** The findings as the improver is given them. */
export function driftReport(drift: Drift[]) {
  const label = {
    "dead-path": "names a path that does not exist",
    "dead-name": "names code that is not in the source",
    "code-newer": "its code changed after the doc was last reviewed",
  };
  return drift
    .slice(0, 60)
    .map((d) => `- ${d.doc}: ${label[d.kind]}: ${d.detail}`)
    .join("\n");
}
