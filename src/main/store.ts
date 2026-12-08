import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import {
  Attempt,
  CallRecord,
  ContextEntry,
  Dashboard,
  Gap,
  GapKind,
  GapStatus,
  HYPOTHESIS_CHARS,
  Message,
  NodeSummary,
  NodeWrite,
  Objective,
  Path,
  Proposal,
  Schedule,
  ScheduleStatus,
  Session,
  SPEC_CHARS,
  TreeNode,
  WriteNode,
} from "../shared/types";
export const tokens = (s: string) =>
  Math.ceil(Buffer.byteLength(s, "utf8") / 3);
export const within = (p: string, root: string) =>
  root === "/" || p === root || p.startsWith(root + "/");
export const isRaw = (p: string) => /^\/sessions\/[^/]+\/[^/]+\/raw$/.test(p);
const now = () => new Date().toISOString();
export class Store {
  db: Database.Database;
  constructor(file: string) {
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY,parent_id TEXT REFERENCES nodes(id),path TEXT UNIQUE NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,content TEXT NOT NULL,summary TEXT NOT NULL,tokens INTEGER NOT NULL,pinned INTEGER DEFAULT 0,private INTEGER DEFAULT 0,importance INTEGER DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,last_used_at TEXT);
  CREATE INDEX IF NOT EXISTS nodes_parent ON nodes(parent_id);
  CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(title,summary,content,content='nodes',content_rowid='rowid');
  CREATE TRIGGER IF NOT EXISTS nodes_ai AFTER INSERT ON nodes BEGIN INSERT INTO nodes_fts(rowid,title,summary,content) VALUES(new.rowid,new.title,new.summary,new.content); END;
  CREATE TRIGGER IF NOT EXISTS nodes_ad AFTER DELETE ON nodes BEGIN INSERT INTO nodes_fts(nodes_fts,rowid,title,summary,content) VALUES('delete',old.rowid,old.title,old.summary,old.content); END;
  CREATE TRIGGER IF NOT EXISTS nodes_au AFTER UPDATE ON nodes BEGIN INSERT INTO nodes_fts(nodes_fts,rowid,title,summary,content) VALUES('delete',old.rowid,old.title,old.summary,old.content); INSERT INTO nodes_fts(rowid,title,summary,content) VALUES(new.rowid,new.title,new.summary,new.content); END;
  CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,date TEXT NOT NULL,title TEXT NOT NULL,project TEXT NOT NULL,private INTEGER DEFAULT 0,ended INTEGER DEFAULT 0,compacted INTEGER DEFAULT 0,context TEXT DEFAULT '[]');
  CREATE TABLE IF NOT EXISTS pins(id TEXT PRIMARY KEY,at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY,action TEXT NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,timestamp TEXT NOT NULL,session TEXT NOT NULL,model TEXT NOT NULL,provider TEXT NOT NULL,tier TEXT NOT NULL,reason TEXT NOT NULL,input_tokens INTEGER,cached_tokens INTEGER,cache_write_tokens INTEGER,output_tokens INTEGER,cost REAL,latency REAL,verification TEXT,escalated INTEGER);
  CREATE TABLE IF NOT EXISTS gaps(id TEXT PRIMARY KEY,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,session TEXT,kind TEXT NOT NULL,title TEXT NOT NULL,detail TEXT NOT NULL,fingerprint TEXT UNIQUE NOT NULL,count INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL,branch TEXT,worktree TEXT,summary TEXT NOT NULL DEFAULT '',diff TEXT NOT NULL DEFAULT '',tests TEXT NOT NULL DEFAULT '',log TEXT NOT NULL DEFAULT '',proposal_id TEXT,run_at TEXT);
  CREATE TABLE IF NOT EXISTS objectives(session TEXT PRIMARY KEY,spec TEXT NOT NULL,command TEXT NOT NULL,direction TEXT NOT NULL,pattern TEXT,timeout_ms INTEGER NOT NULL DEFAULT 300000,reading TEXT,created_at TEXT NOT NULL,protect TEXT NOT NULL DEFAULT '{}',holdout TEXT,audit TEXT);
  CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,session TEXT NOT NULL,n INTEGER NOT NULL,hypothesis TEXT NOT NULL,status TEXT NOT NULL,score REAL,signature TEXT NOT NULL DEFAULT '',why TEXT NOT NULL DEFAULT '',start_tree TEXT NOT NULL DEFAULT '',end_tree TEXT NOT NULL DEFAULT '',diff TEXT NOT NULL DEFAULT '',transcript TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,closed_at TEXT,holdout REAL,UNIQUE(session,n));
  CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY,session TEXT NOT NULL,name TEXT NOT NULL,task TEXT NOT NULL,kind TEXT NOT NULL,spec TEXT NOT NULL,next_due TEXT,check_command TEXT,check_reach TEXT NOT NULL DEFAULT '',skip_unchanged INTEGER NOT NULL DEFAULT 0,force_hours REAL NOT NULL DEFAULT 0,max_skips INTEGER NOT NULL DEFAULT 0,times INTEGER NOT NULL DEFAULT 0,until TEXT,status TEXT NOT NULL,runs INTEGER NOT NULL DEFAULT 0,skips INTEGER NOT NULL DEFAULT 0,last_hash TEXT NOT NULL DEFAULT '',last_run_at TEXT,last_checked_at TEXT,last_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
  PRAGMA user_version = 2;`);
    this.migrate();
    if (!this.get("/")) {
      this.write({
        path: "/",
        kind: "folder",
        title: "Memory",
        content: "",
        summary: "Astro’s local memory tree.",
      });
      for (const [path, title, summary] of [
        [
          "/rules",
          "Standing rules",
          "Approved instructions, kept first in context.",
        ],
        [
          "/profile",
          "Your profile",
          "Goals, preferences and personal context.",
        ],
        ["/projects", "Projects", "Plans, decisions and notes for your work."],
        ["/sessions", "Sessions", "Transcripts and compact summaries."],
        ["/knowledge", "Knowledge", "Reusable facts, references and snippets."],
        ["/archive", "Archive", "Retired memories, preserved locally."],
      ])
        this.write({
          path,
          kind: "folder",
          title,
          content: "",
          summary,
          pinned: path === "/rules",
        });
    }
  }
  /**
   * Columns added since a database was first created. `CREATE TABLE IF NOT
   * EXISTS` leaves an existing table as it is, so anything added to a table
   * later has to be added here as well. Additive only: an older build still
   * opens the file, because it names the columns it writes and ignores the
   * ones it does not know.
   */
  private migrate() {
    const has = (table: string, column: string) =>
      (
        this.db.prepare(`PRAGMA table_info(${table})`).all() as {
          name: string;
        }[]
      ).some((c) => c.name === column);
    if (!has("nodes", "summary_stale"))
      this.db.exec(
        "ALTER TABLE nodes ADD COLUMN summary_stale INTEGER DEFAULT 0",
      );
    // The first build with scored work shipped these two tables without the
    // columns an honest eval needs.
    if (!has("objectives", "protect"))
      this.db.exec(
        "ALTER TABLE objectives ADD COLUMN protect TEXT NOT NULL DEFAULT '{}'",
      );
    if (!has("objectives", "holdout"))
      this.db.exec("ALTER TABLE objectives ADD COLUMN holdout TEXT");
    if (!has("objectives", "audit"))
      this.db.exec("ALTER TABLE objectives ADD COLUMN audit TEXT");
    if (!has("attempts", "holdout"))
      this.db.exec("ALTER TABLE attempts ADD COLUMN holdout REAL");
  }
  get(path: string) {
    return this.db
      .prepare("SELECT * FROM nodes WHERE path=?")
      .get(Path.parse(path)) as TreeNode | undefined;
  }
  read(path: string) {
    const n = this.get(path);
    if (!n) throw new Error("Memory node not found.");
    this.db
      .prepare("UPDATE nodes SET last_used_at=? WHERE id=?")
      .run(now(), n.id);
    return n;
  }
  all() {
    return this.db
      .prepare("SELECT * FROM nodes ORDER BY path")
      .all() as TreeNode[];
  }
  summaries() {
    return this.all().map((n) => this.summary(n));
  }
  summary(n: TreeNode): NodeSummary {
    const { content, ...rest } = n;
    return { ...rest, private: Number(this.isPrivate(n.path)) };
  }
  isPrivate(path: string) {
    let p = path;
    while (true) {
      if (this.get(p)?.private) return true;
      if (p === "/") return false;
      p = p.substring(0, p.lastIndexOf("/")) || "/";
    }
  }
  write(input: NodeWrite) {
    const v = WriteNode.parse(input);
    const old = this.get(v.path);
    const parent =
      v.path === "/"
        ? null
        : this.get(v.path.substring(0, v.path.lastIndexOf("/")) || "/");
    if (v.path !== "/" && !parent)
      throw new Error("Parent folder does not exist.");
    const t = now();
    // A summary is written by whoever saves the node and is not derived
    // again here. When the body changes and the summary arrives unchanged,
    // the summary describes the old body, and retrieval hands summaries out
    // in place of bodies. That is recorded rather than guessed at: the flag
    // is set, and a write that brings a new summary clears it. Kinds whose
    // summary is a label rather than a digest of the content are left alone.
    const labelled =
      v.kind === "folder" ||
      v.kind === "skill" ||
      v.kind === "session" ||
      isRaw(v.path);
    const stale = !old
      ? 0
      : old.summary !== v.summary
        ? 0
        : old.content === v.content
          ? (old.summary_stale ?? 0)
          : labelled || !v.content.trim()
            ? 0
            : 1;
    this.db
      .prepare(
        `INSERT INTO nodes(id,parent_id,path,kind,title,content,summary,tokens,pinned,private,importance,created_at,updated_at,summary_stale) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET kind=excluded.kind,title=excluded.title,content=excluded.content,summary=excluded.summary,tokens=excluded.tokens,pinned=excluded.pinned,private=excluded.private,importance=excluded.importance,updated_at=excluded.updated_at,summary_stale=excluded.summary_stale`,
      )
      .run(
        old?.id ?? randomUUID(),
        parent?.id ?? null,
        v.path,
        v.kind,
        v.title,
        v.content,
        v.summary,
        tokens(v.content),
        v.pinned === undefined ? (old?.pinned ?? 0) : Number(v.pinned),
        v.private === undefined ? (old?.private ?? 0) : Number(v.private),
        v.importance ?? old?.importance ?? 1,
        old?.created_at ?? t,
        t,
        stale,
      );
    return this.read(v.path);
  }
  ensureFolder(path: string, title?: string, isPrivate = false) {
    Path.parse(path);
    if (path === "/") return this.read("/");
    let part = "";
    for (const slug of path.split("/").filter(Boolean)) {
      part += "/" + slug;
      if (!this.get(part))
        this.write({
          path: part,
          kind: "folder",
          title: part === path && title ? title : slug,
          summary: part === path && title ? title : slug,
          content: "",
          private: part === path && isPrivate,
        });
    }
    return this.read(path);
  }
  ls(path: string, depth = 1) {
    Path.parse(path);
    if (!this.get(path)) throw new Error("Memory node not found.");
    const base = path === "/" ? 0 : path.split("/").length - 1;
    return this.all()
      .filter(
        (n) =>
          n.path !== path &&
          within(n.path, path) &&
          n.path.split("/").length - 1 <= base + depth,
      )
      .map((n) => this.summary(n));
  }
  search(query: string, under = "/", limit = 8, includePrivate = true) {
    Path.parse(under);
    const words = query.match(/[\p{L}\p{N}_-]+/gu)?.slice(0, 24);
    if (!words?.length) return [];
    const q = words.map((w) => '"' + w + '"').join(" OR ");
    return (
      this.db
        .prepare(
          `SELECT n.* FROM nodes_fts f JOIN nodes n ON n.rowid=f.rowid WHERE nodes_fts MATCH ? ORDER BY bm25(nodes_fts,5,3,1),n.importance DESC`,
        )
        .all(q) as TreeNode[]
    )
      .filter(
        (n) =>
          within(n.path, under) && (includePrivate || !this.isPrivate(n.path)),
      )
      .slice(0, limit)
      .map((n) => this.summary(n));
  }
  move(path: string, parentPath: string) {
    Path.parse(path);
    Path.parse(parentPath);
    if (
      [
        "/",
        "/rules",
        "/profile",
        "/projects",
        "/sessions",
        "/knowledge",
        "/archive",
        "/research",
      ].includes(path)
    )
      throw new Error("Top-level structure cannot be moved.");
    const node = this.read(path),
      parent = this.read(parentPath);
    if (within(parentPath, path))
      throw new Error("Cannot move a node inside itself.");
    const destination =
      (parentPath === "/" ? "" : parentPath) + "/" + path.split("/").pop();
    if (this.get(destination)) throw new Error("Destination already exists.");
    const priv = this.isPrivate(path);
    this.db.transaction(() => {
      const descendants = this.all().filter((n) => within(n.path, path));
      for (const n of descendants)
        this.db
          .prepare("UPDATE nodes SET path=?,updated_at=? WHERE id=?")
          .run(destination + n.path.slice(path.length), now(), n.id);
      this.db
        .prepare("UPDATE nodes SET parent_id=?,private=? WHERE id=?")
        .run(parent.id, Number(priv), node.id);
    })();
    return destination;
  }
  archive(path: string) {
    const bucket = "/archive/" + randomUUID();
    this.ensureFolder(bucket, "Archived " + now().slice(0, 10));
    try {
      return this.move(path, bucket);
    } catch (e) {
      this.db.prepare("DELETE FROM nodes WHERE path=?").run(bucket);
      throw e;
    }
  }
  project(name: string) {
    // An existing project may be named by its path, which is what sessions
    // carry and the picker hands back, as well as by its title.
    if (/^\/projects\/[^/]+$/.test(name) && this.get(name)) return name;
    const slug = name
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80);
    if (!slug) return "";
    const base = "/projects/" + slug;
    this.ensureFolder(base, name);
    this.ensureFolder(base + "/decisions", "Decisions");
    this.ensureFolder(base + "/notes", "Notes");
    if (!this.get(base + "/plan"))
      this.write({
        path: base + "/plan",
        kind: "plan",
        title: "Project plan",
        content: JSON.stringify({ milestones: [] }, null, 2),
        summary:
          "No milestones yet. Add milestones with title, status, and verify checks.",
      });
    return base;
  }
  newSession(project: string, isPrivate: boolean) {
    const id = randomUUID(),
      date = now().slice(0, 10),
      base = "/sessions/" + date + "/" + id;
    const p = project ? this.project(project) : "";
    this.ensureFolder("/sessions/" + date);
    this.write({
      path: base,
      kind: "session",
      title: "New session",
      content: "",
      summary: "An active conversation with Astro.",
      private: isPrivate,
    });
    this.write({
      path: base + "/raw",
      kind: "artifact",
      title: "Full transcript",
      content: "[]",
      summary: "Raw transcript. Never loaded automatically.",
      private: isPrivate,
    });
    this.db
      .prepare(
        "INSERT INTO sessions(id,date,title,project,private) VALUES(?,?,?,?,?)",
      )
      .run(id, date, "New session", p, Number(isPrivate));
    return this.session(id);
  }
  session(id: string): Session {
    const row = this.db
      .prepare("SELECT * FROM sessions WHERE id=?")
      .get(id) as any;
    if (!row) throw new Error("Session not found.");
    return {
      ...row,
      private: !!row.private,
      ended: !!row.ended,
      context: JSON.parse(row.context),
      messages: JSON.parse(
        this.read("/sessions/" + row.date + "/" + id + "/raw").content,
      ),
    };
  }
  sessions() {
    return (
      this.db
        .prepare(
          "SELECT id FROM sessions WHERE rowid IN (SELECT rowid FROM sessions ORDER BY rowid DESC LIMIT 50) OR id IN (SELECT id FROM pins) ORDER BY rowid DESC",
        )
        .all() as { id: string }[]
    ).map((r) => this.session(r.id));
  }
  /**
   * Branch a conversation: a new session seeded with everything up to and
   * including one message. The original is untouched, so a direction can be
   * tried without losing the thread it came from.
   */
  forkSession(id: string, upTo: number) {
    const source = this.session(id);
    const take = source.messages.slice(0, Math.max(1, upTo + 1));
    if (!take.length) throw new Error("Nothing to branch from.");
    // `project` is already a tree path; newSession slugifies a *name*, so the
    // path is carried over directly instead of being slugified a second time.
    const forked = this.newSession("", source.private);
    this.db
      .prepare("UPDATE sessions SET project=? WHERE id=?")
      .run(source.project, forked.id);
    forked.project = source.project;
    forked.title = ("⑂ " + source.title).slice(0, 200);
    forked.messages = take;
    forked.context = source.context;
    forked.compacted = 0;
    this.saveSession(forked);
    return this.session(forked.id);
  }
  /**
   * Move a conversation to another project, or to none. A session's project
   * is one column: its own nodes live under /sessions whatever the project,
   * so nothing in the tree moves. What the conversation already wrote into
   * the old project (decisions, notes) stays there, because it was true of
   * that project when it was written.
   */
  setProject(id: string, project: string) {
    this.session(id);
    const path = project.trim() ? this.project(project) : "";
    if (project.trim() && !path) throw new Error("That is not a project name.");
    this.db.prepare("UPDATE sessions SET project=? WHERE id=?").run(path, id);
    return this.session(id);
  }
  /** Rename a conversation. The session node title follows it. */
  renameSession(id: string, title: string) {
    const s = this.session(id);
    s.title = title.trim().slice(0, 200) || "Untitled session";
    this.saveSession(s);
    return s;
  }
  /**
   * Permanently remove a conversation: its sessions row and the whole
   * /sessions/<date>/<id> subtree, deepest path first so parent references go
   * last. Memory the conversation wrote elsewhere in the tree is untouched.
   */
  deleteSession(id: string) {
    const row = this.db
      .prepare("SELECT date FROM sessions WHERE id=?")
      .get(id) as { date: string } | undefined;
    if (!row) throw new Error("Session not found.");
    const base = "/sessions/" + row.date + "/" + id;
    this.db.transaction(() => {
      const doomed = this.all()
        .filter((n) => within(n.path, base))
        .sort((a, b) => b.path.length - a.path.length);
      for (const n of doomed)
        this.db.prepare("DELETE FROM nodes WHERE id=?").run(n.id);
      this.db.prepare("DELETE FROM sessions WHERE id=?").run(id);
      this.db.prepare("DELETE FROM objectives WHERE session=?").run(id);
      this.db.prepare("DELETE FROM attempts WHERE session=?").run(id);
      this.db.prepare("DELETE FROM schedules WHERE session=?").run(id);
      this.db.prepare("DELETE FROM pins WHERE id=?").run(id);
    })();
  }
  /** What the user pinned to the top of the side bar: chat ids and project paths, oldest pin first. */
  pins() {
    return (
      this.db.prepare("SELECT id FROM pins ORDER BY at, rowid").all() as {
        id: string;
      }[]
    ).map((r) => r.id);
  }
  /** Pin or unpin a chat (by id) or a project (by path). Anything else is refused. */
  setPinned(id: string, value: boolean) {
    if (!value) {
      this.db.prepare("DELETE FROM pins WHERE id=?").run(id);
      return;
    }
    const known = /^\/projects\/[^/]+$/.test(id)
      ? !!this.get(id)
      : !!this.db.prepare("SELECT 1 FROM sessions WHERE id=?").get(id);
    if (!known) throw new Error("Only a chat or a project can be pinned.");
    this.db
      .prepare("INSERT OR IGNORE INTO pins(id,at) VALUES(?,?)")
      .run(id, now());
  }
  /**
   * Remove a project folder from the side bar. Its chats are kept and become
   * plain chats; its plan, decisions and notes move to /archive rather than
   * being deleted, so removing a folder never destroys what was written in it.
   */
  deleteProject(path: string) {
    if (!/^\/projects\/[^/]+$/.test(path) || !this.get(path))
      throw new Error("That is not a project.");
    return this.db.transaction(() => {
      this.db
        .prepare("UPDATE sessions SET project='' WHERE project=?")
        .run(path);
      this.db.prepare("DELETE FROM pins WHERE id=?").run(path);
      return this.archive(path);
    })();
  }
  saveSession(s: Session) {
    this.db.transaction(() => {
      this.db
        .prepare(
          "UPDATE sessions SET title=?,private=?,ended=?,compacted=?,context=? WHERE id=?",
        )
        .run(
          s.title,
          Number(s.private),
          Number(s.ended),
          s.compacted,
          JSON.stringify(s.context),
          s.id,
        );
      const base = "/sessions/" + s.date + "/" + s.id;
      const root = this.read(base);
      this.write({
        path: root.path,
        kind: root.kind,
        content: root.content,
        summary: root.summary,
        importance: root.importance,
        private: s.private,
        pinned: !!root.pinned,
        title: s.title,
      });
      this.write({
        path: base + "/raw",
        kind: "artifact",
        title: "Full transcript",
        // Provider thinking/reasoning is display-only and must never reach
        // disk. Stripping here (rather than at the call site) means no caller
        // can persist it by accident. See AGENTS.md.
        content: JSON.stringify(
          s.messages.map(({ reasoning: _reasoning, ...m }) => m),
        ),
        summary: "Full user/assistant transcript. Never loaded automatically.",
        // The raw transcript holds every sealed reply in full, so it is
        // private if any of them is -- unlocking the chat does not unseal
        // what was written while private memory was in context.
        private: s.private || s.messages.some((m) => m.sealed),
      });
    })();
  }
  // ---- gaps: the self-improvement ledger ----------------------------------
  /**
   * Record a gap, or count a repeat of one. Same fingerprint = same gap. A
   * repeat of a dismissed gap stays dismissed (the user said no); a repeat
   * of an applied one reopens it, because the fix evidently did not take.
   */
  recordGap(g: {
    session: string | null;
    kind: GapKind;
    title: string;
    detail: string;
    fingerprint?: string;
  }): { gap: Gap; fresh: boolean } {
    const fingerprint =
      g.fingerprint ??
      g.kind +
        ":" +
        g.title
          .toLowerCase()
          .replace(/[^a-z.]+/g, " ")
          .trim()
          .slice(0, 120);
    const existing = this.db
      .prepare("SELECT * FROM gaps WHERE fingerprint=?")
      .get(fingerprint) as Gap | undefined;
    if (existing) {
      const status: GapStatus =
        existing.status === "applied" || existing.status === "failed"
          ? "open"
          : existing.status;
      this.db
        .prepare(
          "UPDATE gaps SET count=count+1,updated_at=?,status=?,detail=CASE WHEN length(detail)<4000 THEN detail||char(10)||'---'||char(10)||? ELSE detail END WHERE id=?",
        )
        .run(now(), status, g.detail.slice(0, 2000), existing.id);
      return {
        gap: this.gap(existing.id)!,
        fresh: existing.status !== status && status === "open",
      };
    }
    const t = now();
    const gap: Gap = {
      id: randomUUID(),
      created_at: t,
      updated_at: t,
      session: g.session,
      kind: g.kind,
      title: g.title.slice(0, 200),
      detail: g.detail.slice(0, 6000),
      fingerprint,
      count: 1,
      status: "open",
      branch: null,
      worktree: null,
      summary: "",
      diff: "",
      tests: "",
      log: "",
      proposal_id: null,
      run_at: null,
    };
    this.db
      .prepare(
        "INSERT INTO gaps VALUES(@id,@created_at,@updated_at,@session,@kind,@title,@detail,@fingerprint,@count,@status,@branch,@worktree,@summary,@diff,@tests,@log,@proposal_id,@run_at)",
      )
      .run(gap);
    return { gap, fresh: true };
  }
  gap(id: string) {
    return this.db.prepare("SELECT * FROM gaps WHERE id=?").get(id) as
      Gap | undefined;
  }
  gaps(status?: GapStatus | GapStatus[]) {
    if (!status)
      return this.db
        .prepare("SELECT * FROM gaps ORDER BY updated_at DESC LIMIT 200")
        .all() as Gap[];
    const list = Array.isArray(status) ? status : [status];
    return this.db
      .prepare(
        `SELECT * FROM gaps WHERE status IN (${list.map(() => "?").join(",")}) ORDER BY count DESC, updated_at DESC`,
      )
      .all(...list) as Gap[];
  }
  updateGap(id: string, patch: Partial<Gap>) {
    const current = this.gap(id);
    if (!current) throw new Error("Gap no longer exists.");
    const next = { ...current, ...patch, updated_at: now() };
    this.db
      .prepare(
        "UPDATE gaps SET updated_at=@updated_at,status=@status,branch=@branch,worktree=@worktree,summary=@summary,diff=@diff,tests=@tests,log=@log,proposal_id=@proposal_id,run_at=@run_at,count=@count WHERE id=@id",
      )
      .run(next);
    return next;
  }
  /** Improvement runs started since local midnight, for the daily cap. */
  improveRunsToday(now = new Date()) {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const r = this.db
      .prepare("SELECT count(*) n FROM gaps WHERE run_at>=?")
      .get(start.toISOString()) as { n: number };
    return r.n;
  }
  // ---- scored work: one objective per conversation, and its attempts ------
  /**
   * Strict fields, capped on the way in. The caps are what keep this a
   * record: a field with no limit becomes the essay a markdown file would
   * have been.
   */
  setObjective(o: Omit<Objective, "created_at">) {
    const row: Objective = {
      ...o,
      spec: o.spec.trim().slice(0, SPEC_CHARS),
      command: o.command.trim().slice(0, 2000),
      pattern: o.pattern ? o.pattern.slice(0, 200) : null,
      holdout: o.holdout ? o.holdout.trim().slice(0, 2000) : null,
      created_at: now(),
    };
    this.db
      .prepare(
        "INSERT INTO objectives(session,spec,command,direction,pattern,timeout_ms,reading,created_at,protect,holdout,audit) VALUES(@session,@spec,@command,@direction,@pattern,@timeout_ms,@reading,@created_at,@protect,@holdout,@audit) ON CONFLICT(session) DO UPDATE SET spec=@spec,command=@command,direction=@direction,pattern=@pattern,timeout_ms=@timeout_ms,reading=@reading,created_at=@created_at,protect=@protect,holdout=@holdout,audit=@audit",
      )
      .run(row);
    return row;
  }
  setReading(session: string, reading: Objective["reading"]) {
    this.db
      .prepare("UPDATE objectives SET reading=? WHERE session=?")
      .run(reading, session);
  }
  setAudit(session: string, audit: string) {
    this.db
      .prepare("UPDATE objectives SET audit=? WHERE session=?")
      .run(audit.slice(0, 4000), session);
  }
  objective(session: string) {
    return this.db
      .prepare("SELECT * FROM objectives WHERE session=?")
      .get(session) as Objective | undefined;
  }
  /** Drop a conversation's attempts: a new way of scoring makes them incomparable. */
  clearAttempts(session: string) {
    this.db.prepare("DELETE FROM attempts WHERE session=?").run(session);
  }
  attempts(session: string) {
    return this.db
      .prepare("SELECT * FROM attempts WHERE session=? ORDER BY n")
      .all(session) as Attempt[];
  }
  openAttempt(session: string) {
    return this.db
      .prepare("SELECT * FROM attempts WHERE session=? AND status='running'")
      .get(session) as Attempt | undefined;
  }
  /** Start an attempt. One may be open per conversation. */
  beginAttempt(a: { session: string; hypothesis: string; start_tree: string }) {
    if (this.openAttempt(a.session))
      throw new Error("An attempt is already open in this conversation.");
    const last = this.db
      .prepare("SELECT max(n) n FROM attempts WHERE session=?")
      .get(a.session) as { n: number | null };
    const row: Attempt = {
      id: randomUUID(),
      session: a.session,
      n: last.n === null ? 0 : last.n + 1,
      hypothesis: a.hypothesis
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, HYPOTHESIS_CHARS),
      status: "running",
      score: null,
      holdout: null,
      signature: "",
      why: "",
      start_tree: a.start_tree,
      end_tree: "",
      diff: "",
      transcript: "",
      created_at: now(),
      closed_at: null,
    };
    this.db
      .prepare(
        "INSERT INTO attempts(id,session,n,hypothesis,status,score,signature,why,start_tree,end_tree,diff,transcript,created_at,closed_at,holdout) VALUES(@id,@session,@n,@hypothesis,@status,@score,@signature,@why,@start_tree,@end_tree,@diff,@transcript,@created_at,@closed_at,@holdout)",
      )
      .run(row);
    return row;
  }
  updateAttempt(
    id: string,
    patch: Partial<
      Pick<
        Attempt,
        | "status"
        | "score"
        | "holdout"
        | "signature"
        | "why"
        | "end_tree"
        | "diff"
        | "transcript"
      >
    >,
  ) {
    const current = this.db
      .prepare("SELECT * FROM attempts WHERE id=?")
      .get(id) as Attempt | undefined;
    if (!current) throw new Error("Attempt no longer exists.");
    const next: Attempt = {
      ...current,
      ...patch,
      signature: (patch.signature ?? current.signature).slice(0, 160),
      why: (patch.why ?? current.why)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, HYPOTHESIS_CHARS),
      diff: (patch.diff ?? current.diff).slice(0, 120),
    };
    if (current.status === "running" && next.status !== "running")
      next.closed_at = now();
    this.db
      .prepare(
        "UPDATE attempts SET status=@status,score=@score,holdout=@holdout,signature=@signature,why=@why,end_tree=@end_tree,diff=@diff,transcript=@transcript,closed_at=@closed_at WHERE id=@id",
      )
      .run(next);
    return next;
  }
  // ---- scheduled work ------------------------------------------------------
  addSchedule(
    r: Pick<Schedule, "session" | "name" | "task" | "kind" | "spec"> &
      Partial<
        Pick<
          Schedule,
          | "next_due"
          | "check_command"
          | "check_reach"
          | "skip_unchanged"
          | "force_hours"
          | "max_skips"
          | "times"
          | "until"
        >
      >,
  ): Schedule {
    const id = "sch-" + randomUUID().slice(0, 8);
    this.db
      .prepare(
        "INSERT INTO schedules(id,session,name,task,kind,spec,next_due,check_command,check_reach,skip_unchanged,force_hours,max_skips,times,until,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?)",
      )
      .run(
        id,
        r.session,
        r.name,
        r.task,
        r.kind,
        r.spec,
        r.next_due ?? null,
        r.check_command ?? null,
        r.check_reach ?? "",
        r.skip_unchanged ?? 0,
        r.force_hours ?? 0,
        r.max_skips ?? 0,
        r.times ?? 0,
        r.until ?? null,
        now(),
      );
    return this.schedule(id)!;
  }
  schedule(id: string) {
    return this.db.prepare("SELECT * FROM schedules WHERE id=?").get(id) as
      Schedule | undefined;
  }
  /** Oldest first. `session` narrows it to one conversation's. */
  schedules(session?: string, status?: ScheduleStatus) {
    return (
      this.db
        .prepare("SELECT * FROM schedules ORDER BY created_at, rowid")
        .all() as Schedule[]
    ).filter(
      (r) =>
        (!session || r.session === session) && (!status || r.status === status),
    );
  }
  updateSchedule(
    id: string,
    patch: Partial<
      Pick<
        Schedule,
        | "next_due"
        | "status"
        | "runs"
        | "skips"
        | "last_hash"
        | "last_run_at"
        | "last_checked_at"
        | "last_note"
      >
    >,
  ) {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (!keys.length) return;
    this.db
      .prepare(
        `UPDATE schedules SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`,
      )
      .run(...keys.map((k) => patch[k] ?? null), id);
  }
  propose(action: string, payload: unknown) {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO proposals VALUES(?,?,?,?)")
      .run(id, action, JSON.stringify(payload), now());
    return id;
  }
  proposals() {
    return this.db
      .prepare("SELECT * FROM proposals ORDER BY created_at")
      .all() as Proposal[];
  }
  /** Estimated spend since midnight, for the daily ceiling. */
  spentToday(now = new Date()) {
    const day = now.toISOString().slice(0, 10);
    const r = this.db
      .prepare(
        "SELECT coalesce(sum(cost),0) spent FROM calls WHERE substr(timestamp,1,10)=?",
      )
      .get(day) as { spent: number };
    return r.spent;
  }
  log(c: CallRecord) {
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO calls VALUES(@id,@timestamp,@session,@model,@provider,@tier,@reason,@input_tokens,@cached_tokens,@cache_write_tokens,@output_tokens,@cost,@latency,@verification,@escalated)",
      )
      .run({ ...c, id, timestamp: now() });
    return id;
  }
  /** The newest calls that failed in transport. No prompt is in this table. */
  failedCalls(limit: number) {
    return this.db
      .prepare(
        "SELECT id,timestamp,provider,model,tier,latency FROM calls WHERE verification='transport error' ORDER BY timestamp DESC, rowid DESC LIMIT ?",
      )
      .all(limit) as {
      id: string;
      timestamp: string;
      provider: string;
      model: string;
      tier: string;
      latency: number;
    }[];
  }
  /** Calls made and calls failed since an ISO timestamp. */
  callCounts(since: string) {
    return this.db
      .prepare(
        "SELECT count(*) calls,coalesce(sum(verification='transport error'),0) failed FROM calls WHERE timestamp>=?",
      )
      .get(since) as { calls: number; failed: number };
  }
  dashboard(): Dashboard {
    const r = this.db
      .prepare(
        "SELECT count(*) calls,coalesce(sum(cost),0) cost,coalesce(sum(input_tokens),0) input,coalesce(sum(cached_tokens),0) cached,coalesce(sum(output_tokens),0) output,coalesce(avg(latency),0) latency FROM calls",
      )
      .get() as any;
    const answer = this.db
      .prepare(
        "SELECT count(*) total,coalesce(sum(escalated),0) escalated FROM calls WHERE tier='answer'",
      )
      .get() as any;
    return {
      ...r,
      escalationRate: answer.total ? answer.escalated / answer.total : 0,
      cacheRate: r.input ? r.cached / r.input : 0,
      routes: this.db
        .prepare(
          "SELECT provider,count(*) count FROM calls WHERE tier='answer' GROUP BY provider",
        )
        .all(),
      days: this.db
        .prepare(
          "SELECT substr(timestamp,1,10) day,sum(cost) cost,count(*) calls FROM calls GROUP BY day ORDER BY day DESC LIMIT 30",
        )
        .all(),
      recent: this.db
        .prepare("SELECT * FROM calls ORDER BY timestamp DESC LIMIT 50")
        .all(),
    } as Dashboard;
  }
  close() {
    this.db.close();
  }
}
