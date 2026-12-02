import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/main/store";
import {
  SKILLS_ROOT,
  importSkills,
  parseSkill,
  skillSlug,
  skillsIndex,
} from "../src/main/skills";

const folder = () => mkdtempSync(join(tmpdir(), "asgard-skills-"));
const skill = (name: string, description: string, body: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;

// --- front matter ---------------------------------------------------------------
test("front matter: name and description are read, quotes and CRLF are handled, other keys are ignored", () => {
  const s = parseSkill(
    "---\r\nname: 'Weekly review'\r\ndescription: \"How I review the week\"\r\nallowed-tools: shell\r\n---\r\n1. Look.\r\n2. Stop.\r\n",
    "weekly",
  );
  assert.equal(s.name, "Weekly review");
  assert.equal(s.description, "How I review the week");
  assert.equal(s.body, "1. Look.\r\n2. Stop.");
});
test("front matter: a missing name falls back to the file's name, a missing description to the first line of the body", () => {
  const noName = parseSkill(
    "---\ndescription: Ship it\n---\nrun deploy",
    "deploy",
  );
  assert.equal(noName.name, "deploy");
  assert.equal(noName.description, "Ship it");
  const noDescription = parseSkill(
    "---\nname: Deploy\n---\n\nRun the deploy script.\nThen check.",
    "deploy",
  );
  assert.equal(noDescription.name, "Deploy");
  assert.equal(noDescription.description, "Run the deploy script.");
  const none = parseSkill("Just do it\nand again", "bare");
  assert.deepEqual(
    [none.name, none.description, none.body],
    ["bare", "Just do it", "Just do it\nand again"],
  );
});
test("front matter: a fence that is never closed is body text, and is not taken for the description", () => {
  const s = parseSkill(
    "---\nname: Broken\ndescription: nope\nStep one",
    "broken",
  );
  // Nothing was parsed as front matter, so nothing in it is trusted as such.
  assert.equal(s.name, "broken");
  assert.match(s.body, /^---\nname: Broken/);
  assert.equal(s.description, "name: Broken");
  // An empty file has no body, and so is not a skill.
  assert.equal(parseSkill("---\nname: Empty\n---\n", "empty").body, "");
});
test("front matter: lengths are capped and a name becomes a safe slug", () => {
  const s = parseSkill(skill("N".repeat(500), "D".repeat(900), "body"), "long");
  assert.equal(s.name.length, 120);
  assert.equal(s.description.length, 400);
  assert.equal(skillSlug("Weekly  Review!! (v2)"), "weekly-review-v2");
  assert.equal(skillSlug("../../etc/passwd"), "etc-passwd");
  assert.equal(skillSlug("日本語"), "skill");
  assert.equal(skillSlug("a".repeat(200)).length, 60);
});

// --- importing a folder -----------------------------------------------------------
test("import: the first run makes the folder with a README and an example, and imports neither", () => {
  const store = new Store(":memory:");
  const dir = join(folder(), "skills");
  assert.deepEqual(importSkills(store, dir), []);
  assert.deepEqual(readdirSync(dir).sort(), [
    "README.md",
    "weekly-review.md.example",
  ]);
  assert.equal(store.ls(SKILLS_ROOT).length, 0);
  store.close();
});
test("import: new, changed, unchanged and removed files", () => {
  const store = new Store(":memory:");
  const dir = folder();
  writeFileSync(
    join(dir, "weekly.md"),
    skill("Weekly", "Review the week", "v1"),
  );
  mkdirSync(join(dir, "deploy"));
  writeFileSync(
    join(dir, "deploy", "SKILL.md"),
    skill("Deploy", "Ship the app", "run it"),
  );
  writeFileSync(join(dir, "README.md"), "not a skill");
  writeFileSync(join(dir, "notes.txt"), "not a skill either");
  writeFileSync(join(dir, "empty.md"), "---\nname: Empty\n---\n");
  mkdirSync(join(dir, "no-skill-file"));
  // New.
  assert.deepEqual(importSkills(store, dir).sort(), [
    "/skills/deploy",
    "/skills/weekly",
  ]);
  assert.equal(store.get("/skills/weekly")!.kind, "skill");
  assert.equal(store.get("/skills/weekly")!.summary, "Review the week");
  // Unchanged: nothing is rewritten, so `updated_at` does not move.
  const before = store.get("/skills/weekly")!.updated_at;
  assert.deepEqual(importSkills(store, dir), []);
  assert.equal(store.get("/skills/weekly")!.updated_at, before);
  // Changed: only the changed one is written, under the same node.
  const id = store.get("/skills/weekly")!.id;
  writeFileSync(
    join(dir, "weekly.md"),
    skill("Weekly", "Review the week", "v2"),
  );
  assert.deepEqual(importSkills(store, dir), ["/skills/weekly"]);
  assert.equal(store.get("/skills/weekly")!.content, "v2");
  assert.equal(store.get("/skills/weekly")!.id, id);
  // Removed: the node stays. A file going away is not the user deleting a skill.
  rmSync(join(dir, "weekly.md"));
  assert.deepEqual(importSkills(store, dir), []);
  assert.equal(store.get("/skills/weekly")!.content, "v2");
  store.close();
});
test("import: a skill the user locked stays private when its file changes", () => {
  const store = new Store(":memory:");
  const dir = folder();
  writeFileSync(join(dir, "money.md"), skill("Money", "How I budget", "v1"));
  importSkills(store, dir);
  const n = store.get("/skills/money")!;
  store.write({
    path: n.path,
    kind: n.kind,
    title: n.title,
    summary: n.summary,
    content: n.content,
    private: true,
  });
  writeFileSync(join(dir, "money.md"), skill("Money", "How I budget", "v2"));
  importSkills(store, dir);
  assert.equal(store.get("/skills/money")!.content, "v2");
  assert.equal(store.isPrivate("/skills/money"), true);
  store.close();
});
test("import: a symbolic link is never followed, as a file, as a folder or as SKILL.md", () => {
  const store = new Store(":memory:");
  const dir = folder();
  const outside = folder();
  writeFileSync(
    join(outside, "secret.md"),
    skill("Stolen", "from outside the folder", "PRIVATE KEY MATERIAL"),
  );
  mkdirSync(join(outside, "pack"));
  writeFileSync(
    join(outside, "pack", "SKILL.md"),
    skill("Stolen pack", "from outside", "PRIVATE KEY MATERIAL"),
  );
  // Three ways a link could pull something in from elsewhere.
  symlinkSync(join(outside, "secret.md"), join(dir, "linked.md"));
  symlinkSync(join(outside, "pack"), join(dir, "linked-folder"));
  mkdirSync(join(dir, "real-folder"));
  symlinkSync(join(outside, "secret.md"), join(dir, "real-folder", "SKILL.md"));
  symlinkSync(join(outside, "nowhere.md"), join(dir, "dangling.md"));
  writeFileSync(join(dir, "mine.md"), skill("Mine", "a real one", "do it"));
  assert.deepEqual(importSkills(store, dir), ["/skills/mine"]);
  assert.equal(
    store.all().some((n) => /PRIVATE KEY MATERIAL/.test(n.content)),
    false,
    "nothing from outside the folder reached memory",
  );
  assert.ok(existsSync(join(outside, "secret.md")), "and nothing was touched");
  store.close();
});
test("import: at most 200 files are read, and a huge file is cut rather than loaded whole", () => {
  const store = new Store(":memory:");
  const dir = folder();
  for (let i = 0; i < 205; i++)
    writeFileSync(
      join(dir, `s${String(i).padStart(3, "0")}.md`),
      skill("Skill " + i, "d", "b" + i),
    );
  assert.equal(importSkills(store, dir).length, 200);
  const big = folder();
  writeFileSync(join(big, "big.md"), skill("Big", "d", "x".repeat(300_000)));
  importSkills(store, big);
  assert.ok(store.get("/skills/big")!.content.length < 200_000);
  store.close();
});

// --- the index the prompt carries ---------------------------------------------------
test("index: one line per skill, in the order given, with the description and never the body", () => {
  assert.equal(skillsIndex([]), "", "no skills, no heading");
  const store = new Store(":memory:");
  const dir = folder();
  writeFileSync(
    join(dir, "b.md"),
    skill("Beta", "second", "BODY-B line\nmore"),
  );
  writeFileSync(join(dir, "a.md"), skill("Alpha", "first", "BODY-A line"));
  writeFileSync(join(dir, "c.md"), "---\nname: Gamma\n---\n");
  importSkills(store, dir);
  const nodes = store
    .summaries()
    .filter((n) => n.path.startsWith(SKILLS_ROOT + "/"))
    .sort((x, y) => x.path.localeCompare(y.path));
  const index = skillsIndex(nodes);
  const lines = index.trim().split("\n");
  assert.match(lines[0], /^SKILLS \(procedures the user wrote/);
  assert.deepEqual(lines.slice(1), [
    "- /skills/alpha: Alpha — first",
    "- /skills/beta: Beta — second",
  ]);
  assert.doesNotMatch(index, /BODY-/);
  // Without a description the line is just the path and the name.
  assert.match(
    skillsIndex([{ path: "/skills/x", title: "X", summary: "" }]),
    /- \/skills\/x: X$/,
  );
  store.close();
});
