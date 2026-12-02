import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { NESTED_AGENTS } from "../src/main/docgarden";

// --- the rules kept beside the code -------------------------------------------------
// Each folder's AGENTS.md is read by whoever edits that folder, so it stays
// short, and every rule in it either names the test that holds it or says
// plainly that nothing does. A named test that was renamed or deleted fails
// here, which is what keeps "held by a test" from becoming a figure of speech.
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
test("each folder's AGENTS.md is short, links nowhere dead, and every rule says what holds it", () => {
  for (const file of NESTED_AGENTS) {
    const text = read(file);
    const lines = text.split("\n");
    assert.ok(lines.length <= 60, `${file} is ${lines.length} lines`);
    for (const m of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g))
      if (!/^[a-z]+:/i.test(m[1]))
        assert.ok(
          existsSync(resolve(process.cwd(), dirname(file), m[1])),
          `${file} -> ${m[1]}`,
        );
    for (const rule of lines.filter((l) => l.startsWith("- ")))
      assert.match(
        rule,
        /(Tests?: ("|`npm run test:ui`)|\(no test[:)])/,
        `${file}: a rule names its test or says there is none: ${rule.slice(0, 80)}`,
      );
  }
});
test("every test a nested AGENTS.md names exists", () => {
  const source = readdirSync(resolve(process.cwd(), "tests"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => read(join("tests", f)))
    .join("\n");
  const missing: string[] = [];
  for (const file of NESTED_AGENTS)
    for (const rule of read(file)
      .split("\n")
      .filter((l) => /Tests?: "/.test(l)))
      for (const m of rule
        .slice(rule.search(/Tests?: "/))
        .matchAll(/"([^"]+)"/g))
        if (
          !source.includes(`test("${m[1]}"`) &&
          !source.includes(`test(\n  "${m[1]}"`)
        )
          missing.push(`${file}: ${m[1]}`);
  assert.deepEqual(missing, []);
});

// --- the shape of a design doc --------------------------------------------------------
// A design doc is three things in a fixed order: the rules a change must keep
// (one line each, findable by search), how the thing works now (short), and a
// link to its history. Essays were the old shape: one rule cost a whole page to
// find, and any edit rewrote a paragraph-long line.
const DESIGN = "docs/design-docs";
const designDocs = () =>
  readdirSync(resolve(process.cwd(), DESIGN))
    .filter(
      (f) => f.endsWith(".md") && !["index.md", "core-beliefs.md"].includes(f),
    )
    .sort();
const section = (text: string, name: string) => {
  const from = text.indexOf(`\n## ${name}\n`);
  if (from < 0) return null;
  const rest = text.slice(from + name.length + 5);
  const to = rest.search(/\n## /);
  return to < 0 ? rest : rest.slice(0, to);
};
test("every design doc is rules, then how it works, then history", () => {
  for (const f of designDocs()) {
    const text = read(join(DESIGN, f));
    const at = ["Rules", "How it works", "History"].map((h) =>
      text.indexOf(`\n## ${h}\n`),
    );
    assert.ok(
      at.every((i) => i > 0) && at[0] < at[1] && at[1] < at[2],
      `${f} needs ## Rules, ## How it works and ## History, in that order`,
    );
    const rules = section(text, "Rules")!
      .split("\n")
      .filter((l) => l.startsWith("- "));
    assert.ok(rules.length >= 3, `${f} states its rules`);
    // conventions.md is the cross-domain list; the tests are named where
    // each rule is held, in the domain docs and the folder files.
    if (f !== "conventions.md")
      for (const rule of rules)
        assert.match(
          rule,
          /(Tests?: ("|`npm run test:ui`)|\(no test[ :)])/,
          `${f}: a rule names its test or says there is none: ${rule.slice(0, 80)}`,
        );
    for (const para of section(text, "How it works")!.split(/\n\s*\n/)) {
      if (/^(\||```|#|\s*[-*] |\s*\d+\. )/.test(para.trim())) continue;
      const count = para.trim().split(/\s+/).length;
      assert.ok(count <= 130, `${f}: a paragraph of ${count} words; split it`);
    }
  }
});
test("every test a design doc's rules name exists", () => {
  const source = readdirSync(resolve(process.cwd(), "tests"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => read(join("tests", f)))
    .join("\n");
  const missing: string[] = [];
  for (const f of designDocs())
    for (const rule of (section(read(join(DESIGN, f)), "Rules") ?? "")
      .split("\n")
      .filter((l) => /Tests?: "/.test(l)))
      for (const m of rule
        .slice(rule.search(/Tests?: "/))
        .matchAll(/"([^"]+)"/g))
        if (!source.includes(`test("${m[1]}"`)) missing.push(`${f}: ${m[1]}`);
  assert.deepEqual(missing, []);
});

// --- what is generated stays generated ------------------------------------------------
import { spawnSync } from "node:child_process";
test("the generated parts of the knowledge base match their data: run `npm run docs`", () => {
  const r = spawnSync(process.execPath, ["scripts/docs.mjs", "--check"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

import { DOC_PATHS } from "../src/main/improve";
test("a doc-gardening run may tend the rules kept beside the code, and still no code", () => {
  for (const file of NESTED_AGENTS) assert.ok(DOC_PATHS.test(file), file);
  for (const file of [
    "src/main/engine.ts",
    "src/main/AGENTS.md.ts",
    "tests/core.test.ts",
    "scripts/docs.mjs",
  ])
    assert.ok(!DOC_PATHS.test(file), file);
});

// --- procedures as skills -------------------------------------------------------------
test("each repo skill says when to use it, stays a short workflow, and its references exist", () => {
  const dir = ".claude/skills";
  const skills = readdirSync(resolve(process.cwd(), dir)).filter((d) =>
    existsSync(resolve(process.cwd(), dir, d, "SKILL.md")),
  );
  assert.ok(skills.length >= 3);
  for (const s of skills) {
    const file = join(dir, s, "SKILL.md");
    const text = read(file);
    const head = /^---\nname: ([a-z-]+)\ndescription: (.+)\n---\n/.exec(text);
    assert.ok(head, `${file} opens with name and description`);
    assert.equal(head![1], s, `${file}: the name is the folder's`);
    assert.match(head![2], /^Use when /, `${file}: says when to use it`);
    assert.ok(text.split("\n").length <= 40, `${file} is a short workflow`);
    assert.match(text, /\n1\. /, `${file} has numbered steps`);
    for (const m of text.matchAll(/\]\(([^)#\s]+)\)/g))
      assert.ok(
        existsSync(resolve(process.cwd(), dir, s, m[1])),
        `${file} -> ${m[1]}`,
      );
  }
});
