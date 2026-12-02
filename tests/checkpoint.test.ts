import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Checkpoints } from "../src/main/checkpoint";

// Real git against real folders: what is promised is what ends up on disk.
function rig(limits?: { files: number; bytes: number; timeoutMs: number }) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "asgard-cp-home-")));
  const folder = join(home, "project");
  mkdirSync(folder);
  const store = join(home, ".store");
  const cp = new Checkpoints(store, home, limits);
  const put = (name: string, text: string) => {
    mkdirSync(join(folder, name, ".."), { recursive: true });
    writeFileSync(join(folder, name), text);
  };
  const get = (name: string) => readFileSync(join(folder, name), "utf8");
  return {
    home,
    folder,
    store,
    cp,
    put,
    get,
    done: () => rmSync(home, { recursive: true, force: true }),
  };
}

test("a restore puts back changed files, brings back deleted ones and removes new ones", () => {
  const { folder, cp, put, get, done } = rig();
  put("bot.py", "v1\n");
  put("lib/util.py", "util\n");
  const first = cp.snapshot(folder, "first");
  assert.ok(first.ok);
  put("bot.py", "v2\n");
  rmSync(join(folder, "lib/util.py"));
  put("scratch.txt", "new\n");
  const second = cp.snapshot(folder);
  assert.ok(second.ok && first.ok && second.tree !== first.tree);
  assert.match(cp.diffStat(folder, first.tree, second.tree), /3 files changed/);
  const back = cp.restore(folder, first.tree);
  assert.ok(back.ok);
  assert.equal(back.changed, 3);
  assert.equal(get("bot.py"), "v1\n");
  assert.equal(get("lib/util.py"), "util\n");
  assert.equal(existsSync(join(folder, "scratch.txt")), false);
  // And the restore can itself be undone from what it returned.
  assert.equal(back.before, second.tree);
  assert.ok(cp.restore(folder, back.before!).ok);
  assert.equal(get("bot.py"), "v2\n");
  assert.equal(existsSync(join(folder, "scratch.txt")), true);
  done();
});

test("a snapshot writes nothing into the folder or its own repository", () => {
  const { folder, cp, put, done } = rig();
  put("a.txt", "a\n");
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: folder, encoding: "utf8" });
  git("init", "-q");
  git("add", "a.txt");
  const index = readFileSync(join(folder, ".git/index"));
  const objects = git("count-objects").stdout;
  put("b.txt", "b\n");
  const snap = cp.snapshot(folder, "keep");
  assert.ok(snap.ok);
  assert.deepEqual(readFileSync(join(folder, ".git/index")), index);
  assert.equal(git("count-objects").stdout, objects);
  assert.equal(git("for-each-ref").stdout, "");
  assert.equal(git("status", "--porcelain").stdout, "A  a.txt\n?? b.txt\n");
  done();
});

test("ignored files are neither recorded nor touched by a restore", () => {
  const { folder, cp, put, get, done } = rig();
  put(".gitignore", "data/\n");
  put("data/train.csv", "big\n");
  put("model.py", "v1\n");
  const first = cp.snapshot(folder);
  assert.ok(first.ok);
  put("data/train.csv", "bigger\n");
  put("model.py", "v2\n");
  const second = cp.snapshot(folder);
  assert.ok(second.ok && first.ok);
  assert.match(cp.diffStat(folder, first.tree, second.tree), /1 file changed/);
  assert.ok(cp.restore(folder, first.tree).ok);
  assert.equal(get("model.py"), "v1\n");
  assert.equal(get("data/train.csv"), "bigger\n");
  done();
});

test("the home folder, a folder outside it and an oversized folder are refused with the reason", () => {
  const { home, folder, cp, put, done } = rig({
    files: 3,
    bytes: 1024,
    timeoutMs: 20000,
  });
  assert.match(
    cp.snapshot(home).ok ? "" : (cp.snapshot(home) as any).why,
    /home folder itself/,
  );
  const outside = realpathSync(mkdtempSync(join(tmpdir(), "asgard-cp-out-")));
  assert.match((cp.snapshot(outside) as any).why, /outside the home folder/);
  rmSync(outside, { recursive: true, force: true });
  for (const n of ["a", "b", "c", "d"]) put(n + ".txt", n);
  assert.match(
    (cp.snapshot(folder) as any).why,
    /4 files that are not ignored/,
  );
  const big = join(home, "big");
  mkdirSync(big);
  writeFileSync(join(big, "blob.bin"), "x".repeat(4096));
  assert.match((cp.snapshot(big) as any).why, /Add data and build output/);
  done();
});

test("a restore to a tree that was never recorded is refused and changes nothing", () => {
  const { folder, cp, put, get, done } = rig();
  put("a.txt", "a\n");
  assert.ok(cp.snapshot(folder).ok);
  put("a.txt", "b\n");
  const r = cp.restore(folder, "0".repeat(40));
  assert.equal(r.ok, false);
  assert.match(r.why ?? "", /no longer in the store/);
  assert.equal(get("a.txt"), "b\n");
  assert.equal(cp.restore(folder, "HEAD; rm -rf .").ok, false);
  done();
});
