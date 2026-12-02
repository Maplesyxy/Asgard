import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/main/store";

const file = () =>
  join(mkdtempSync(join(tmpdir(), "asgard-store-")), "asgard.sqlite");

// --- a database an older build made ------------------------------------------------
/**
 * The tables exactly as the first build (2026-09-25) created them: no `gaps`
 * table, which arrived on 2026-10-31, and no `summary_stale` column, which
 * arrived on 2026-12-02. Written out rather than derived from the current
 * code, so that a change to the current definitions cannot quietly change
 * what "old" means here.
 */
function firstBuildDatabase(path: string) {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.exec(`CREATE TABLE nodes(id TEXT PRIMARY KEY,parent_id TEXT REFERENCES nodes(id),path TEXT UNIQUE NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,content TEXT NOT NULL,summary TEXT NOT NULL,tokens INTEGER NOT NULL,pinned INTEGER DEFAULT 0,private INTEGER DEFAULT 0,importance INTEGER DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,last_used_at TEXT);
  CREATE INDEX nodes_parent ON nodes(parent_id);
  CREATE VIRTUAL TABLE nodes_fts USING fts5(title,summary,content,content='nodes',content_rowid='rowid');
  CREATE TRIGGER nodes_ai AFTER INSERT ON nodes BEGIN INSERT INTO nodes_fts(rowid,title,summary,content) VALUES(new.rowid,new.title,new.summary,new.content); END;
  CREATE TRIGGER nodes_ad AFTER DELETE ON nodes BEGIN INSERT INTO nodes_fts(nodes_fts,rowid,title,summary,content) VALUES('delete',old.rowid,old.title,old.summary,old.content); END;
  CREATE TRIGGER nodes_au AFTER UPDATE ON nodes BEGIN INSERT INTO nodes_fts(nodes_fts,rowid,title,summary,content) VALUES('delete',old.rowid,old.title,old.summary,old.content); INSERT INTO nodes_fts(rowid,title,summary,content) VALUES(new.rowid,new.title,new.summary,new.content); END;
  CREATE TABLE sessions(id TEXT PRIMARY KEY,date TEXT NOT NULL,title TEXT NOT NULL,project TEXT NOT NULL,private INTEGER DEFAULT 0,ended INTEGER DEFAULT 0,compacted INTEGER DEFAULT 0,context TEXT DEFAULT '[]');
  CREATE TABLE proposals(id TEXT PRIMARY KEY,action TEXT NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL);
  CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  CREATE TABLE calls(id TEXT PRIMARY KEY,timestamp TEXT NOT NULL,session TEXT NOT NULL,model TEXT NOT NULL,provider TEXT NOT NULL,tier TEXT NOT NULL,reason TEXT NOT NULL,input_tokens INTEGER,cached_tokens INTEGER,cache_write_tokens INTEGER,output_tokens INTEGER,cost REAL,latency REAL,verification TEXT,escalated INTEGER);
  PRAGMA user_version = 1;`);
  const at = "2026-09-26T10:00:00.000Z";
  const node = db.prepare(
    "INSERT INTO nodes(id,parent_id,path,kind,title,content,summary,tokens,pinned,private,importance,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  node.run(
    "n-root",
    null,
    "/",
    "folder",
    "Memory",
    "",
    "root",
    0,
    0,
    0,
    1,
    at,
    at,
  );
  for (const top of [
    "rules",
    "profile",
    "projects",
    "sessions",
    "knowledge",
    "archive",
  ])
    node.run(
      "n-" + top,
      "n-root",
      "/" + top,
      "folder",
      top,
      "",
      top,
      0,
      Number(top === "rules"),
      0,
      1,
      at,
      at,
    );
  node.run(
    "n-fact",
    "n-knowledge",
    "/knowledge/kettle",
    "fact",
    "Kettle",
    "The kettle descales with citric acid.",
    "How to descale the kettle.",
    12,
    1,
    1,
    3,
    at,
    at,
  );
  node.run(
    "n-day",
    "n-sessions",
    "/sessions/2026-09-26",
    "folder",
    "day",
    "",
    "day",
    0,
    0,
    0,
    1,
    at,
    at,
  );
  node.run(
    "n-s",
    "n-day",
    "/sessions/2026-09-26/s1",
    "session",
    "Old chat",
    "",
    "An old conversation.",
    0,
    0,
    0,
    1,
    at,
    at,
  );
  node.run(
    "n-raw",
    "n-s",
    "/sessions/2026-09-26/s1/raw",
    "artifact",
    "Full transcript",
    JSON.stringify([{ role: "user", content: "hello from September", at }]),
    "Raw transcript.",
    10,
    0,
    0,
    1,
    at,
    at,
  );
  db.prepare(
    "INSERT INTO sessions(id,date,title,project,private) VALUES(?,?,?,?,?)",
  ).run("s1", "2026-09-26", "Old chat", "", 0);
  db.prepare("INSERT INTO settings VALUES('config',?)").run('{"kept":true}');
  db.prepare(
    "INSERT INTO calls VALUES('c1',?,'s1','claude-opus-5','claude','deep','because',100,40,0,20,0.01,900,'received response',0)",
  ).run(at);
  db.close();
}
test("a database made by the first build opens, gains what was added since, and keeps every row", () => {
  const path = file();
  firstBuildDatabase(path);
  const store = new Store(path);
  // Nothing was re-seeded over what was there.
  assert.equal(store.all().filter((n) => n.path === "/").length, 1);
  assert.equal(store.get("/")!.id, "n-root");
  assert.equal(store.all().length, 11);
  const fact = store.get("/knowledge/kettle")!;
  assert.deepEqual(
    [fact.id, fact.content, fact.pinned, fact.private, fact.importance],
    ["n-fact", "The kettle descales with citric acid.", 1, 1, 3],
  );
  assert.equal(fact.summary_stale, 0, "the new column reads as not stale");
  assert.equal(store.session("s1").messages[0].content, "hello from September");
  assert.equal(
    (
      store.db
        .prepare("SELECT value FROM settings WHERE key='config'")
        .get() as any
    ).value,
    '{"kept":true}',
  );
  assert.equal(
    (
      store.db
        .prepare("SELECT cached_tokens FROM calls WHERE id='c1'")
        .get() as any
    ).cached_tokens,
    40,
  );
  // The full-text index built by the old triggers still answers.
  assert.deepEqual(
    store.search("citric").map((n) => n.path),
    ["/knowledge/kettle"],
  );
  // What was added since is there and usable.
  const { gap, fresh } = store.recordGap({
    session: "s1",
    kind: "attachment",
    title: "Cannot read .xyz",
    detail: "d",
  });
  assert.equal(fresh, true);
  assert.equal(store.gap(gap.id)!.title, "Cannot read .xyz");
  // And the old rows can be written to with today's code.
  store.write({
    path: "/knowledge/kettle",
    kind: "fact",
    title: "Kettle",
    content: "Use vinegar instead.",
    summary: "How to descale the kettle, revised.",
  });
  assert.deepEqual(
    store.search("vinegar").map((n) => n.path),
    ["/knowledge/kettle"],
  );
  assert.equal(store.search("citric").length, 0, "the index followed the edit");
  store.close();
});
test("opening a database twice changes nothing, and a build from before the new column can still use the file", () => {
  const path = file();
  const first = new Store(path);
  first.write({
    path: "/knowledge/a",
    kind: "fact",
    title: "A",
    content: "alpha body",
    summary: "alpha",
  });
  const before = first.all().map((n) => [n.id, n.path, n.updated_at]);
  first.close();
  const second = new Store(path);
  assert.deepEqual(
    second.all().map((n) => [n.id, n.path, n.updated_at]),
    before,
    "no row was re-seeded or rewritten on open",
  );
  second.close();
  // An older build names the columns it writes. With one more column in the
  // table its insert still goes through, and the new column takes its default.
  const old = new Database(path);
  old
    .prepare(
      "INSERT INTO nodes(id,parent_id,path,kind,title,content,summary,tokens,pinned,private,importance,created_at,updated_at) VALUES('old-1',(SELECT id FROM nodes WHERE path='/knowledge'),'/knowledge/b','fact','B','written by an older build','beta',5,0,0,1,'t','t')",
    )
    .run();
  old.close();
  const third = new Store(path);
  assert.equal(third.get("/knowledge/b")!.summary_stale, 0);
  assert.deepEqual(
    third.search("older").map((n) => n.path),
    ["/knowledge/b"],
  );
  third.close();
});

// --- the index stays in step with the tree ------------------------------------------
test("search follows a node through a move, an archive and a deleted conversation", () => {
  const store = new Store(":memory:");
  store.ensureFolder("/knowledge/tools");
  store.write({
    path: "/knowledge/zeppelin",
    kind: "fact",
    title: "Zeppelin",
    content: "Airships use helium.",
    summary: "About airships.",
  });
  const moved = store.move("/knowledge/zeppelin", "/knowledge/tools");
  assert.deepEqual(
    store.search("helium").map((n) => n.path),
    [moved],
  );
  assert.equal(store.search("helium", "/knowledge/tools").length, 1);
  assert.equal(store.search("helium", "/profile").length, 0);
  const archived = store.archive(moved);
  assert.match(archived, /^\/archive\//);
  assert.deepEqual(
    store.search("helium").map((n) => n.path),
    [archived],
    "archived, not gone, and found where it now is",
  );
  // A deleted conversation leaves nothing behind in the index.
  const s = store.newSession("", false);
  s.messages = [
    { role: "user", content: "xylophone practice at nine", at: "t" },
  ];
  store.saveSession(s);
  assert.equal(store.search("xylophone").length, 1);
  store.deleteSession(s.id);
  assert.equal(store.search("xylophone").length, 0);
  assert.equal(
    (
      store.db
        .prepare(
          "SELECT count(*) AS n FROM nodes_fts WHERE nodes_fts MATCH 'xylophone'",
        )
        .get() as any
    ).n,
    0,
  );
  store.close();
});
test("a private parent hides its children from a search that excludes private memory, before and after a move", () => {
  const store = new Store(":memory:");
  store.ensureFolder("/profile/health", "Health", true);
  store.write({
    path: "/profile/health/allergy",
    kind: "fact",
    title: "Allergy",
    content: "Allergic to penicillin.",
    summary: "An allergy.",
  });
  assert.equal(store.search("penicillin", "/", 8, false).length, 0);
  assert.equal(store.search("penicillin", "/", 8, true).length, 1);
  // Moved out from under the private folder, it carries the flag with it.
  const moved = store.move("/profile/health/allergy", "/knowledge");
  assert.equal(store.isPrivate(moved), true);
  assert.equal(store.search("penicillin", "/", 8, false).length, 0);
  store.close();
});
test("the fifty most recent conversations are listed, newest first", () => {
  const store = new Store(":memory:");
  const ids: string[] = [];
  for (let i = 0; i < 53; i++) ids.push(store.newSession("", false).id);
  const listed = store.sessions().map((s) => s.id);
  assert.equal(listed.length, 50);
  assert.equal(listed[0], ids[52]);
  assert.equal(listed.includes(ids[0]), false);
  store.close();
});

test("a database from the first build with scored work gains the columns an honest eval needs and keeps its rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "asgard-store-climb-"));
  const file = join(dir, "asgard.sqlite");
  const first = new Store(file);
  // The two tables as that build made them.
  first.db.exec(
    "DROP TABLE objectives; DROP TABLE attempts;" +
      "CREATE TABLE objectives(session TEXT PRIMARY KEY,spec TEXT NOT NULL,command TEXT NOT NULL,direction TEXT NOT NULL,pattern TEXT,timeout_ms INTEGER NOT NULL DEFAULT 300000,reading TEXT,created_at TEXT NOT NULL);" +
      "CREATE TABLE attempts(id TEXT PRIMARY KEY,session TEXT NOT NULL,n INTEGER NOT NULL,hypothesis TEXT NOT NULL,status TEXT NOT NULL,score REAL,signature TEXT NOT NULL DEFAULT '',why TEXT NOT NULL DEFAULT '',start_tree TEXT NOT NULL DEFAULT '',end_tree TEXT NOT NULL DEFAULT '',diff TEXT NOT NULL DEFAULT '',transcript TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,closed_at TEXT,UNIQUE(session,n));" +
      "INSERT INTO objectives VALUES('s1','spec','sh score.sh','max',NULL,300000,'number','2026-12-02T00:00:00.000Z');" +
      "INSERT INTO attempts VALUES('a0','s1',0,'baseline','improved',10,'','','','','','','2026-12-02T00:00:00.000Z','2026-12-02T00:00:01.000Z');",
  );
  first.close();
  const store = new Store(file);
  const o = store.objective("s1")!;
  assert.equal(o.command, "sh score.sh");
  assert.equal(o.protect, "{}");
  assert.equal(o.holdout, null);
  assert.equal(o.audit, null);
  assert.equal(store.attempts("s1")[0].score, 10);
  assert.equal(store.attempts("s1")[0].holdout, null);
  // And the new shape is writable on the old file.
  const row = store.beginAttempt({
    session: "s1",
    hypothesis: "a new idea for the bot",
    start_tree: "",
  });
  store.updateAttempt(row.id, { status: "improved", score: 12, holdout: 7 });
  assert.equal(store.attempts("s1")[1].holdout, 7);
  store.setAudit("s1", '{"bypassed":false}');
  assert.equal(store.objective("s1")!.audit, '{"bypassed":false}');
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
