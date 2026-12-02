// Writes the parts of the knowledge base that are derived from data, so
// nobody edits the same fact in two places:
//
//   docs/design-docs/index.md              the catalogue, from each design doc's front matter
//   docs/exec-plans/tech-debt-tracker.md   open and closed debt, from docs/exec-plans/tech-debt.json
//   docs/QUALITY_SCORE.md                  grades and trend, from docs/quality.json
//   docs/exec-plans/<plan>.md (its steps)  from docs/exec-plans/plans.json
//   docs/PLANS.md (open steps)             the same rows, the ones not done
//
// `npm run docs` rewrites them. `npm run docs -- --check` changes nothing and
// exits 1 when a committed file differs from what would be written, which is
// what `npm test` runs.
//
// A generated region sits between two comment lines in an otherwise
// hand-written file:
//   <!-- generated:start NAME ... -->
//   <!-- generated:end NAME -->
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderSteps, stepIssues } from "./plan-steps.mjs";

const check = process.argv.includes("--check");
const root = process.cwd();
const read = (p) => readFileSync(join(root, p), "utf8");

/** The `key: value` lines between the opening and closing `---`. */
export function frontMatter(text) {
  if (!text.startsWith("---\n")) return { fields: {}, body: text };
  const end = text.indexOf("\n---\n", 4);
  if (end < 0) return { fields: {}, body: text };
  const fields = {};
  for (const line of text.slice(4, end).split("\n")) {
    const at = line.indexOf(": ");
    if (at < 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 2).trim();
    fields[key] =
      key === "covers"
        ? value
            .replace(/^\[|\]$/g, "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : value;
  }
  return { fields, body: text.slice(end + 5) };
}

/** Replace what is between a named pair of markers. */
function fill(text, name, content, file) {
  const start = text.indexOf(`<!-- generated:start ${name}`);
  const endMark = `<!-- generated:end ${name} -->`;
  const end = text.indexOf(endMark);
  if (start < 0 || end < 0)
    throw new Error(`${file} has no generated region named ${name}`);
  const open = text.indexOf("-->", start) + 3;
  return text.slice(0, open) + "\n" + content + "\n" + text.slice(end);
}
const row = (cells) => "| " + cells.join(" | ") + " |";
const table = (head, rows) =>
  [row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");

const outputs = new Map();

// --- the design-doc catalogue ---------------------------------------------------
{
  const dir = "docs/design-docs";
  const docs = readdirSync(join(root, dir))
    .filter((f) => f.endsWith(".md") && f !== "index.md")
    .sort()
    .map((f) => ({ f, ...frontMatter(read(join(dir, f))).fields }));
  for (const d of docs)
    if (!d.description || !d.reviewed)
      throw new Error(`${dir}/${d.f} needs description and reviewed in its front matter`);
  const rows = docs
    // A doc with no `tests` line is not about one domain's behaviour (the
    // beliefs, the conventions); the index names those in its own prose.
    .filter((d) => d.tests !== undefined)
    .map((d) => [
      `[${d.f.slice(0, -3)}](${d.f})`,
      d.description,
      d.tests,
      d.live ?? "",
      d.reviewed,
    ]);
  const file = join(dir, "index.md");
  outputs.set(
    file,
    fill(
      read(file),
      "catalogue",
      table(["Doc", "Covers", "Tests", "Live", "Reviewed"], rows),
      file,
    ),
  );
}

// --- the debt tracker and the quality score ------------------------------------------
// Their rows are data: numbered, dated, sorted and counted by scripts and
// agents alike. The Markdown keeps the prose around them and is rendered.
{
  const debt = JSON.parse(read("docs/exec-plans/tech-debt.json"));
  const numbers = debt.open.map((d) => d.n);
  if (new Set(numbers).size !== numbers.length)
    throw new Error("tech-debt.json: two open items share a number");
  const file = "docs/exec-plans/tech-debt-tracker.md";
  let text = fill(
    read(file),
    "open",
    table(
      ["#", "Since", "Domain", "The debt", "What would settle it"],
      debt.open.map((d) => [d.n, d.since, d.domain, d.debt, d.settle]),
    ),
    file,
  );
  text = fill(
    text,
    "closed",
    table(
      ["Since", "Closed", "The debt", "How"],
      debt.closed.map((d) => [d.since, d.closed, d.debt, d.how]),
    ),
    file,
  );
  outputs.set(file, text);
}
{
  const quality = JSON.parse(read("docs/quality.json"));
  const graded = (rows, label) =>
    table(
      [label, "Grade", "Evidence", "What holds it down"],
      rows.map((r) => {
        if (!/^[ABCD]$/.test(r.grade))
          throw new Error(`quality.json: ${r.name} has no grade A to D`);
        return [r.name, `**${r.grade}**`, r.evidence, r.holds];
      }),
    );
  const file = "docs/QUALITY_SCORE.md";
  let text = fill(read(file), "domains", graded(quality.domains, "Domain"), file);
  text = fill(text, "layers", graded(quality.layers, "Layer"), file);
  text = fill(
    text,
    "trend",
    table(
      ["Date", "Change"],
      quality.trend.map((t) => [t.date, t.change]),
    ),
    file,
  );
  outputs.set(file, text);
}

// --- plan steps ------------------------------------------------------------------------
// Progress is rows; the plan's prose is not. Each plan listed in plans.json
// gets its checklist written from the rows, and PLANS.md lists every step
// still open across the active plans.
{
  const { plans } = JSON.parse(read("docs/exec-plans/plans.json"));
  const problems = plans.flatMap(stepIssues);
  if (problems.length) throw new Error("plans.json: " + problems.join("; "));
  const open = [];
  for (const plan of plans) {
    const file = join("docs/exec-plans", plan.file);
    outputs.set(file, fill(read(file), "steps", renderSteps(plan.steps), file));
    if (plan.file.startsWith("active/"))
      for (const s of plan.steps)
        if (!s.done)
          open.push([`[${plan.file.slice(7, -3)}](exec-plans/${plan.file})`, s.n, s.step.trim()]);
  }
  const file = "docs/PLANS.md";
  outputs.set(
    file,
    fill(
      read(file),
      "open-steps",
      open.length ? table(["Plan", "Step", "Still to do"], open) : "Nothing open in the plans tracked as data.",
      file,
    ),
  );
}

let stale = 0;
for (const [file, text] of outputs) {
  if (read(file) === text) continue;
  stale++;
  if (check) console.error(`${file} is out of date: run \`npm run docs\``);
  else {
    writeFileSync(join(root, file), text);
    console.log(`wrote ${file}`);
  }
}
if (check && stale) process.exit(1);
if (!check && !stale) console.log("docs are up to date");
