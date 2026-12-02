// A plan's steps as data. The prose of a plan (goal, approach, decisions)
// stays Markdown; what changes as the work goes -- which step is done, and
// what showed it -- is rows in docs/exec-plans/plans.json, rendered into the
// plan by `npm run docs`. The caps are the point: a field with no limit is
// where a progress log turns into an essay nobody can scan.
export const STEP_CHARS = 320;
export const EVIDENCE_CHARS = 320;

/** What is wrong with one plan's rows; empty when nothing is. */
export function stepIssues(plan) {
  const issues = [];
  const where = plan.file ?? "(no file)";
  if (!/^(active|completed)\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/.test(plan.file ?? ""))
    issues.push(`${where}: file must be active/ or completed/ and a dated plan name`);
  const seen = new Set();
  for (const s of plan.steps ?? []) {
    const at = `${where} step ${s.n}`;
    if (!Number.isInteger(s.n) || seen.has(s.n)) issues.push(`${at}: steps need distinct whole numbers`);
    seen.add(s.n);
    if (typeof s.step !== "string" || !s.step.trim()) issues.push(`${at}: no text`);
    else if (s.step.length > STEP_CHARS) issues.push(`${at}: over ${STEP_CHARS} characters; the detail belongs in the plan's prose`);
    if ((s.evidence ?? "").length > EVIDENCE_CHARS) issues.push(`${at}: evidence over ${EVIDENCE_CHARS} characters`);
    // A step is ticked only with its evidence beside it.
    if (s.done && !(s.evidence ?? "").trim()) issues.push(`${at}: done with no evidence`);
    if (s.done && !/^\d{4}-\d{2}-\d{2}$/.test(s.date ?? "")) issues.push(`${at}: done with no date`);
    if (!s.done && (s.evidence || s.date)) issues.push(`${at}: evidence or a date on a step that is not done`);
  }
  return issues;
}

/** The checklist a plan shows. */
export function renderSteps(steps) {
  return steps
    .map(
      (s) =>
        `- [${s.done ? "x" : " "}] ${s.n}. ${s.step.trim()}` +
        (s.done ? ` Verified ${s.date}: ${s.evidence.trim()}` : ""),
    )
    .join("\n");
}
