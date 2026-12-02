import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
/**
 * Checkpoints of a working folder, for work that is scored and rolled back.
 *
 * A checkpoint is a git tree in a *shadow* git directory under the app's own
 * data folder, with the user's folder as its work tree. Nothing is written
 * into the user's `.git`, their index is never touched, and a folder that is
 * not a repository works the same as one that is. The folder's own
 * `.gitignore` files still apply, so build output and data a project already
 * ignores are neither hashed nor restored.
 *
 * The arguments are fixed here and never come from a model: this is the
 * harness keeping its own record, not a command a turn asked for. What a turn
 * can cause is a snapshot (which changes nothing in the folder) and a restore
 * to a tree this module recorded, and the engine puts a restore to the user
 * the way it puts a command to them.
 */
export const CHECKPOINT_LIMITS = {
  /** Files not ignored by the folder's own rules. */
  files: 20000,
  /** Their total size. A competition's data belongs in `.gitignore`. */
  bytes: 400 * 1024 * 1024,
  /** Wall clock for any one git call. */
  timeoutMs: 60000,
};
/** Never worth hashing, whatever the project's own ignore rules say. */
const ALWAYS_IGNORED = [
  "node_modules/",
  ".venv/",
  "venv/",
  "__pycache__/",
  "*.pyc",
  ".pytest_cache/",
  ".mypy_cache/",
  ".ruff_cache/",
  ".ipynb_checkpoints/",
  ".DS_Store",
];
export type Snapshot = { ok: true; tree: string } | { ok: false; why: string };
export interface Restored {
  ok: boolean;
  why?: string;
  /** Files written back or removed. */
  changed: number;
  /** The tree the folder held before the restore, so it can be undone. */
  before?: string;
}
export class Checkpoints {
  private usable = new Map<string, { ok: boolean; why: string; at: number }>();
  constructor(
    /** Where the shadow git directories live. */
    private root = join(tmpdir(), "asgard-checkpoints"),
    private home = (() => {
      try {
        return realpathSync(homedir());
      } catch {
        return homedir();
      }
    })(),
    private limits = CHECKPOINT_LIMITS,
  ) {}
  private gitDir(folder: string) {
    return join(
      this.root,
      createHash("sha256").update(folder).digest("hex").slice(0, 24),
    );
  }
  private git(folder: string, args: string[], input?: string) {
    const r = spawnSync(
      "git",
      [
        "--git-dir=" + this.gitDir(folder),
        "--work-tree=" + folder,
        "-c",
        "core.quotepath=false",
        "-c",
        "gc.auto=0",
        "-c",
        "user.name=Asgard",
        "-c",
        "user.email=asgard@localhost",
        ...args,
      ],
      {
        cwd: folder,
        encoding: "utf8",
        input,
        timeout: this.limits.timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
        // The user's own git configuration (hooks, signing, templates) has
        // no business in a directory they never see.
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin:/opt/homebrew/bin",
          HOME: this.root,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
        },
      },
    );
    return {
      ok: r.status === 0,
      out: r.stdout ?? "",
      err: (r.stderr ?? "") + (r.error ? String(r.error) : ""),
    };
  }
  /**
   * Whether this folder can be checkpointed, and why not when it cannot.
   * Cached for a minute: the answer is asked once per command.
   */
  available(dir: string): { ok: boolean; why: string } {
    let folder: string;
    try {
      folder = realpathSync(resolve(dir));
    } catch {
      return { ok: false, why: "The working folder does not exist." };
    }
    const cached = this.usable.get(folder);
    if (cached && Date.now() - cached.at < 60000) return cached;
    const answer = this.check(folder);
    this.usable.set(folder, { ...answer, at: Date.now() });
    return answer;
  }
  private check(folder: string): { ok: boolean; why: string } {
    if (folder === this.home)
      return {
        ok: false,
        why: "The working folder is the home folder itself. Set a project folder in Settings to get checkpoints.",
      };
    if (folder !== this.home && !folder.startsWith(this.home + "/"))
      return {
        ok: false,
        why: "The working folder is outside the home folder.",
      };
    if (spawnSync("git", ["--version"]).status !== 0)
      return { ok: false, why: "git is not installed." };
    const made = this.init(folder);
    if (made) return { ok: false, why: made };
    const listed = this.git(folder, [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
    ]);
    if (!listed.ok)
      return {
        ok: false,
        why: "Could not list the folder: " + listed.err.slice(0, 200),
      };
    const names = listed.out.split("\0").filter(Boolean);
    if (names.length > this.limits.files)
      return {
        ok: false,
        why: `The folder holds ${names.length} files that are not ignored (limit ${this.limits.files}). Add data and build output to .gitignore.`,
      };
    let bytes = 0;
    for (const n of names) {
      try {
        bytes += lstatSync(join(folder, n)).size;
      } catch {
        // Listed and gone a moment later; not ours to count.
      }
      if (bytes > this.limits.bytes)
        return {
          ok: false,
          why: `The files that are not ignored pass ${Math.round(this.limits.bytes / 1048576)} MB. Add data and build output to .gitignore.`,
        };
    }
    return { ok: true, why: "" };
  }
  /** Create the shadow directory once. Returns a reason when it cannot. */
  private init(folder: string): string | null {
    const dir = this.gitDir(folder);
    if (existsSync(join(dir, "HEAD"))) return null;
    mkdirSync(dir, { recursive: true });
    const r = spawnSync("git", ["init", "-q", "--bare", dir], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin:/opt/homebrew/bin",
        HOME: this.root,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });
    if (r.status !== 0)
      return "Could not create the checkpoint store: " + (r.stderr ?? "");
    mkdirSync(join(dir, "info"), { recursive: true });
    writeFileSync(
      join(dir, "info", "exclude"),
      ALWAYS_IGNORED.join("\n") + "\n",
    );
    return null;
  }
  /**
   * Record the folder as it stands and return the tree's hash. Changes
   * nothing in the folder. With `keep`, the tree is held under a ref so it
   * outlives any clean-up of the shadow directory.
   */
  snapshot(dir: string, keep?: string): Snapshot {
    const can = this.available(dir);
    if (!can.ok) return { ok: false, why: can.why };
    const folder = realpathSync(resolve(dir));
    const added = this.git(folder, ["add", "-A", "--", "."]);
    if (!added.ok)
      return { ok: false, why: "Snapshot failed: " + added.err.slice(0, 200) };
    const tree = this.git(folder, ["write-tree"]);
    if (!tree.ok)
      return { ok: false, why: "Snapshot failed: " + tree.err.slice(0, 200) };
    const hash = tree.out.trim();
    if (keep) {
      const commit = this.git(folder, ["commit-tree", hash, "-m", keep]);
      if (commit.ok)
        this.git(folder, [
          "update-ref",
          "refs/asgard/" + keep.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 80),
          commit.out.trim(),
        ]);
    }
    return { ok: true, tree: hash };
  }
  /** "3 files changed, 40 insertions(+), 12 deletions(-)", or "" for none. */
  diffStat(dir: string, from: string, to: string) {
    if (!/^[0-9a-f]{40,64}$/.test(from) || !/^[0-9a-f]{40,64}$/.test(to))
      return "";
    if (from === to) return "";
    const folder = realpathSync(resolve(dir));
    const r = this.git(folder, ["diff-tree", "-r", "--shortstat", from, to]);
    return r.ok ? r.out.trim() : "";
  }
  /** Paths that differ between two trees, at most `limit`. */
  changedPaths(dir: string, from: string, to: string, limit = 40) {
    if (!/^[0-9a-f]{40,64}$/.test(from) || !/^[0-9a-f]{40,64}$/.test(to))
      return [];
    const folder = realpathSync(resolve(dir));
    const r = this.git(folder, [
      "diff-tree",
      "-r",
      "--name-only",
      "-z",
      from,
      to,
    ]);
    return r.ok ? r.out.split("\0").filter(Boolean).slice(0, limit) : [];
  }
  /**
   * Put the folder back to a recorded tree. Only files that differ are
   * touched: one the tree does not hold is removed, one it holds differently
   * is rewritten. Ignored files are left alone, because they were never
   * recorded. The state before the restore is recorded first and returned,
   * so a restore can itself be undone.
   */
  restore(dir: string, tree: string, label = "before-restore"): Restored {
    if (!/^[0-9a-f]{40,64}$/.test(tree))
      return { ok: false, why: "Not a checkpoint.", changed: 0 };
    const now = this.snapshot(dir, label + "-" + Date.now());
    if (!now.ok) return { ok: false, why: now.why, changed: 0 };
    if (now.tree === tree) return { ok: true, changed: 0, before: now.tree };
    const folder = realpathSync(resolve(dir));
    const known = this.git(folder, ["cat-file", "-e", tree + "^{tree}"]);
    if (!known.ok)
      return {
        ok: false,
        why: "That checkpoint is no longer in the store.",
        changed: 0,
      };
    const diff = this.git(folder, [
      "diff-tree",
      "-r",
      "--name-status",
      "-z",
      "--no-renames",
      tree,
      now.tree,
    ]);
    if (!diff.ok) return { ok: false, why: diff.err.slice(0, 200), changed: 0 };
    const parts = diff.out.split("\0").filter(Boolean);
    const remove: string[] = [];
    const write: string[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      // Read from the recorded tree to the present: "A" is a file that exists
      // now and did not then, so it goes; anything else is written back.
      if (parts[i] === "A") remove.push(parts[i + 1]);
      else write.push(parts[i + 1]);
    }
    const read = this.git(folder, ["read-tree", tree]);
    if (!read.ok) return { ok: false, why: read.err.slice(0, 200), changed: 0 };
    for (const name of remove) {
      const target = resolve(folder, name);
      if (!target.startsWith(folder + "/")) continue;
      rmSync(target, { force: true });
    }
    if (write.length) {
      const out = this.git(
        folder,
        ["checkout-index", "-f", "-z", "--stdin"],
        write.join("\0") + "\0",
      );
      if (!out.ok)
        return {
          ok: false,
          why: "Restore stopped part way: " + out.err.slice(0, 200),
          changed: remove.length,
          before: now.tree,
        };
    }
    return {
      ok: true,
      changed: remove.length + write.length,
      before: now.tree,
    };
  }
}
