import { existsSync, readdirSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { RunResult, RunSpec } from "./executor";
/**
 * The user's local repo skill graph (`~/Documents/claude_projects/
 * repo-skill-graph` unless Settings says otherwise): a registry of vetted
 * GitHub repositories and design-reference websites, each with a note on
 * when to reach for it, embedded and drawn as a map.
 *
 * Asgard does not reimplement the graph. It runs the graph's own Python
 * tools -- `query.py`, `add_repo.py`, `add_website.py`, `build_graph.py` --
 * through the executor in `home` scope, with every command line built here
 * from validated arguments. The model never writes a shell line for this:
 * it names an action and the fields, and this module decides what runs.
 * That keeps the rule that the executor is the only thing in Asgard that
 * runs anything, and keeps the sandbox (secrets denied, shell rc files
 * read-only) around a tool that clones strangers' repositories.
 *
 * Only `curate` writes a file from here, and it writes exactly the curated
 * fields of one existing entry in `data/repos.json`; the scripts own every
 * other write.
 */
export const SKILL_GRAPH_DEFAULT_DIR = join(
  homedir(),
  "Documents/claude_projects/repo-skill-graph",
);
export type Runner = (spec: RunSpec) => Promise<RunResult>;
export const VERDICTS = ["pass", "pass-with-notes", "hold", "fail"] as const;
const ID = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{0,118}$/,
    "an id is lowercase letters, digits and dashes",
  );
/** What `curate` may write. Mirrors the registry's curated fields exactly. */
export const Curation = z
  .object({
    id: ID,
    summary: z.string().trim().min(1).max(600),
    skills: z.array(z.string().trim().min(1).max(200)).min(3).max(8),
    use_when: z.string().trim().min(1).max(500),
    install: z.string().trim().max(400).optional(),
    caveats: z.string().trim().max(600).optional(),
    triage: z.string().trim().min(1).max(1500),
    verdict: z.enum(VERDICTS),
    sector: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .optional(),
  })
  .strict();
export type CurationInput = z.infer<typeof Curation>;
/** A website entry as `add_website.py` reads it. */
export const WebsiteEntry = z
  .object({
    name: z.string().trim().min(1).max(120),
    url: z.string().trim().url().max(500),
    summary: z.string().trim().min(1).max(600),
    skills: z.array(z.string().trim().min(1).max(200)).min(1).max(12),
    use_when: z.string().trim().min(1).max(500),
    caveats: z.string().trim().max(600).optional(),
    notes: z.string().trim().max(6000).optional(),
    topics: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
    sector: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .optional(),
  })
  .strict();
export type WebsiteInput = z.infer<typeof WebsiteEntry>;
export interface Hit {
  score: number;
  id: string;
  name: string;
  full_name: string;
  kind: "repo" | "website";
  verdict: string;
  url: string;
  sector: string;
  use_when: string;
  caveats: string;
  install: string;
}
/** The fields of one registry entry worth showing in a consent prompt. */
export interface Entry {
  id: string;
  full_name: string;
  url: string;
  kind: "repo" | "website";
  verdict: string;
  sector: string;
  summary: string;
}
/** Same rule as the graph's `common.slug`. */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
/** Single-quoted for /bin/sh; the only quoting the command lines here need. */
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const QUERY_MS = 180000;
const ADD_MS = 600000;
const BUILD_MS = 600000;
export class SkillGraph {
  constructor(
    /** The Settings value; blank means the default folder. */
    private dirSetting: () => string,
    private runner: Runner,
    /** The executor's PATH override and whether home-scope commands may use the network. */
    private reach: () => { path: string; network: boolean },
  ) {}
  dir() {
    return this.dirSetting().trim() || SKILL_GRAPH_DEFAULT_DIR;
  }
  python() {
    return join(this.dir(), ".venv/bin/python");
  }
  /**
   * Where the embedding model is kept. The graph's tools load it with
   * fastembed, whose default cache is a folder under the temporary directory;
   * the executor gives every command a temporary directory of its own, so
   * under the sandbox that cache was always empty, the library tried to
   * download the model, and with the network off every query failed (found
   * by the first real run, 2026-12-02). A folder inside the graph is the same
   * for every run and stays inside what a home-scope command may write.
   */
  modelCache() {
    return join(this.dir(), ".cache", "fastembed");
  }
  /** Whether the model has been downloaded into `modelCache` yet. */
  modelCached() {
    try {
      return readdirSync(this.modelCache()).some((f) =>
        f.startsWith("models--"),
      );
    } catch {
      return false;
    }
  }
  pageUrl() {
    return pathToFileURL(join(this.dir(), "index.html")).href;
  }
  /** Why the graph cannot be used right now, or "" when it can. */
  whyNot() {
    const dir = this.dir();
    if (!existsSync(dir)) return `${dir} does not exist.`;
    if (!existsSync(join(dir, "tools/query.py")))
      return `${dir} has no tools/query.py; it is not the skill graph.`;
    if (!existsSync(this.python()))
      return `${dir} has no .venv; set it up as its README says (uv venv --python 3.12 .venv, then the three packages).`;
    return "";
  }
  available() {
    return this.whyNot() === "";
  }
  /** `owner/repo`, validated; the only shape `add_repo.py` accepts. */
  static repoName(input: string) {
    const name = input
      .trim()
      .replace(/^https?:\/\/github\.com\//, "")
      .replace(/\.git$/, "")
      .replace(/\/+$/, "");
    if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(name))
      throw new Error(
        `"${input}" is not a GitHub repository name. Give it as owner/repo.`,
      );
    return name;
  }
  private async run(args: string[], network: boolean, timeoutMs: number) {
    const why = this.whyNot();
    if (why) throw new Error("The skill graph is not usable: " + why);
    const { path } = this.reach();
    const command = [this.python(), ...args].map(quote).join(" ");
    const env = `FASTEMBED_CACHE_PATH=${quote(this.modelCache())}`;
    const result = await this.runner({
      command: `${env} ${command}`,
      scope: "home",
      cwd: this.dir(),
      network,
      path,
      timeoutMs,
    });
    if (result.exitCode !== 0 || result.timedOut) {
      const tail = (result.stderr || result.stdout).trim().slice(-1200);
      throw new Error(
        `${args[0]} ${result.timedOut ? "timed out" : `exited ${result.exitCode}`}${tail ? ":\n" + tail : "."}`,
      );
    }
    return result;
  }
  /** The closest entries to a task, from `query.py --json`. */
  async query(task: string, k = 5): Promise<Hit[]> {
    const text = task.trim().slice(0, 2000);
    if (!text) throw new Error("A query needs a task.");
    // A query is offline once the model is on disk. The first one has to
    // fetch it, which is allowed only if home-scope commands may use the
    // network at all; otherwise it is refused here with what to do, rather
    // than failing inside the library with a traceback.
    const cached = this.modelCached();
    if (!cached && !this.reach().network)
      throw new Error(
        `The graph's embedding model is not downloaded yet (${this.modelCache()} is empty) and commands may not use the network. Allow network access for commands in Settings for one query, or run tools/query.py once yourself with FASTEMBED_CACHE_PATH set to that folder.`,
      );
    const out = await this.run(
      [
        "tools/query.py",
        text,
        "-k",
        String(Math.min(10, Math.max(1, k))),
        "--json",
      ],
      !cached,
      QUERY_MS,
    );
    // The embedding library prints progress lines to stdout before the
    // JSON, so the last line that parses is the answer.
    const lines = out.stdout.trim().split("\n").reverse();
    for (const line of lines) {
      if (!line.startsWith("[")) continue;
      try {
        const parsed = JSON.parse(line);
        if (Array.isArray(parsed)) return parsed as Hit[];
      } catch {
        // keep looking
      }
    }
    throw new Error("query.py printed no JSON: " + out.stdout.slice(-500));
  }
  /**
   * `add_repo.py owner/repo`: metadata and README through `gh`, a shallow
   * clone into a temporary directory, a SkillSpector scan, and a node filed
   * with verdict hold. Needs the network. Returns the triage the script
   * prints, which is what the model reads before curating.
   */
  async addRepo(fullName: string) {
    const repo = SkillGraph.repoName(fullName);
    const { network } = this.reach();
    if (!network)
      throw new Error(
        "Adding a repository fetches it from GitHub, and commands in the home scope have no network (Settings > Terminal & web). Turn it on, or add the repository from a terminal.",
      );
    const out = await this.run(["tools/add_repo.py", repo], true, ADD_MS);
    return {
      id: slug(repo),
      repo,
      triage: out.stdout.trim().slice(-6000),
    };
  }
  /** Writes the entry file the script reads, runs it, rebuilds the graph. */
  async addWebsite(input: WebsiteInput) {
    const entry = WebsiteEntry.parse(input);
    const dir = join(this.dir(), "data/websites");
    await mkdir(dir, { recursive: true });
    const file = join(dir, "asgard-" + slug(entry.url) + ".json");
    await writeFile(file, JSON.stringify([entry], null, 2) + "\n");
    const out = await this.run(
      [
        "tools/add_website.py",
        "data/websites/" + "asgard-" + slug(entry.url) + ".json",
      ],
      false,
      ADD_MS,
    );
    await this.build();
    const id =
      out.stdout.match(/added\s+(\S+)/)?.[1] ?? "web-" + slug(entry.url);
    return { id, url: entry.url, file };
  }
  private async registry() {
    const file = join(this.dir(), "data/repos.json");
    const db = JSON.parse(await readFile(file, "utf8")) as {
      version: number;
      updated: string | null;
      repos: Record<string, unknown>[];
    };
    if (!Array.isArray(db.repos))
      throw new Error("data/repos.json has no repos list.");
    return { file, db };
  }
  /** One entry's headline fields, for a prompt; throws when it is not there. */
  async entry(id: string): Promise<Entry> {
    const { db } = await this.registry();
    const r = db.repos.find((x) => x.id === id);
    if (!r)
      throw new Error(
        `No entry "${id}" in the skill graph. Add it first, or check the id (owner-repo, lowercase).`,
      );
    return {
      id,
      full_name: String(r.full_name ?? id),
      url: String(r.url ?? ""),
      kind: r.kind === "website" ? "website" : "repo",
      verdict: String(r.verdict ?? "hold"),
      sector: String(r.sector ?? ""),
      summary: String(r.summary ?? ""),
    };
  }
  /**
   * Writes the curated fields of one existing entry and rebuilds. Exactly the
   * fields the registry's README names; nothing else on the node changes.
   */
  async curate(input: CurationInput) {
    // Validated here as well as at the tool, so no caller can write a verdict
    // outside the enum or a field outside the curated set.
    const c = Curation.parse(input);
    const { file, db } = await this.registry();
    const r = db.repos.find((x) => x.id === c.id);
    if (!r) throw new Error(`No entry "${c.id}" in the skill graph.`);
    r.summary = c.summary;
    r.skills = c.skills;
    r.use_when = c.use_when;
    if (c.install !== undefined) r.install = c.install;
    if (c.caveats !== undefined) r.caveats = c.caveats;
    r.triage = c.triage;
    r.verdict = c.verdict;
    if (c.sector) r.sector = c.sector;
    db.updated = new Date().toISOString().slice(0, 10);
    db.repos.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    await writeFile(file, JSON.stringify(db, null, 2) + "\n");
    await this.build();
    return { id: c.id, verdict: c.verdict, file };
  }
  /** `build_graph.py`: embed what changed, relayout, rewrite the page data. */
  async build() {
    await this.run(["tools/build_graph.py"], false, BUILD_MS);
  }
  /** The sector taxonomy, so a curation can name a real one. */
  async sectors(): Promise<{ id: string; name: string }[]> {
    const raw = await readFile(join(this.dir(), "data/sectors.json"), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : ((parsed as { sectors?: unknown[] }).sectors ?? []);
    return (list as { id: string; name: string }[]).map((s) => ({
      id: String(s.id),
      name: String(s.name ?? s.id),
    }));
  }
}
