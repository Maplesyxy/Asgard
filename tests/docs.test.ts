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
