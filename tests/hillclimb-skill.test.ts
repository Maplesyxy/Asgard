import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OBJECTIVE, EVAL_AUDIT } from "../src/main/engine";
import { importSkills, parseSkill } from "../src/main/skills";
import { fixture, req } from "./core.test";

// The method for scored work ships as a reference in the repository and is
// installed as a skill. These hold that it stays importable, and that a turn
// is actually told it exists.
const REFERENCE = join(process.cwd(), "docs/references/hill-climbing.md");

test("the hill-climbing reference is a skill: named, described within the cap, and it says the eval comes first", () => {
  const text = readFileSync(REFERENCE, "utf8");
  const skill = parseSkill(text, "fallback");
  assert.match(skill.name, /^Hill climbing/);
  assert.ok(skill.description.length > 80 && skill.description.length < 400);
  // The description is what makes a model open it: it has to name the work.
  assert.match(skill.description, /hill-climb|optimise/);
  for (const part of [
    /Designing the eval is the most important step/,
    /Attack it before using it/,
    /Four ways a test lied/,
    /A plain climb/,
    /A nested climb/,
    /A double climb/,
    /kept only if/,
  ])
    assert.match(skill.body, part);
});

test("an installed hill-climbing skill is listed in the turn's prompt, and the objective tool sends the model to it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "asgard-skill-"));
  copyFileSync(REFERENCE, join(dir, "hill-climbing.md"));
  const f = fixture([{ text: "Hello." }]);
  const written = importSkills(f.store, dir);
  assert.deepEqual(written, ["/skills/hill-climbing-design-the-eval-first"]);
  const s = f.store.newSession("", false);
  await f.engine.send(req(s.id, { text: "Hello" }));
  assert.match(
    f.requests[0].system,
    /\/skills\/hill-climbing-design-the-eval-first: Hill climbing: design the eval first — Read before any work that pushes a number/,
  );
  assert.match(OBJECTIVE.description, /most important step of a climb/);
  assert.match(
    OBJECTIVE.description,
    /skill on hill climbing is listed, read it first/,
  );
  assert.match(EVAL_AUDIT.description, /WITHOUT doing the work/);
  f.store.close();
  rmSync(dir, { recursive: true, force: true });
});

test("a private skill is listed for Claude and withheld from another provider's prompt", async () => {
  const f = fixture([{ text: "Hello." }, { text: "Hello." }]);
  f.store.ensureFolder("/skills", "Skills");
  f.store.write({
    path: "/skills/family-budget",
    kind: "skill",
    title: "Family budget review",
    summary: "How the household accounts are reviewed.",
    content: "1. Open the ledger.",
    private: true,
  } as any);
  const mine = f.store.newSession("", false);
  await f.engine.send(req(mine.id, { text: "Hello" }));
  assert.match(f.requests[0].system, /Family budget review/);
  const other = f.store.newSession("", false);
  await f.engine.send(req(other.id, { text: "Hello", route: "deepseek" }));
  assert.equal(f.requests[1].provider, "deepseek");
  assert.doesNotMatch(f.requests[1].system, /Family budget review/);
  assert.doesNotMatch(f.requests[1].system, /household accounts/);
  f.store.close();
});
