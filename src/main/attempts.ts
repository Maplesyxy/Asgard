import { template } from "./condense";
import {
  Attempt,
  Direction,
  HYPOTHESIS_CHARS,
  Objective,
  SPEC_CHARS,
} from "../shared/types";
/**
 * Scored work with no model in it: what an objective and an attempt are, how
 * a score is read off a command's output, how a failure is named so repeats
 * can be counted, what the model is shown of the record, and the check that
 * holds a claim of success to a command that actually ran.
 *
 * Pure: no store, no settings, no process. The record is rows of strict
 * fields, and the code here decides what of it reaches a prompt. A ledger a
 * model edits by hand grows into an essay; this one cannot, because the model
 * writes two capped fields and the harness writes the rest.
 */
export { HYPOTHESIS_CHARS, SPEC_CHARS } from "../shared/types";
export type {
  Attempt,
  AttemptStatus,
  Direction,
  Objective,
} from "../shared/types";
const DEFAULT_SCORE =
  /\b(?:score|metric|result|accuracy|acc|loss|rmse|mae|auc|f1|elo|win[_ -]?rate|wins)\b\s*[:=]\s*(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?)/gi;
/** Refuse a pattern that cannot work before anything is run with it. */
export function patternIssue(pattern: string | null | undefined) {
  if (!pattern) return null;
  if (pattern.length > 200) return "The score pattern is over 200 characters.";
  let re: RegExp;
  try {
    re = new RegExp(pattern, "gim");
  } catch {
    return "The score pattern is not a valid regular expression.";
  }
  if (new RegExp("|" + re.source).exec("")!.length < 2)
    return "The score pattern needs one group around the number.";
  return null;
}
/**
 * Read a score off a finished command. The last match wins, because a
 * training log prints the number many times and the final one is the result.
 * With no pattern and no recognisable score line the command is read as a
 * check that passes or fails: 1 for exit 0, 0 otherwise.
 */
export function parseScore(
  output: string,
  exitCode: number | null,
  pattern?: string | null,
): { score: number | null; reading: "number" | "pass-fail" | "none" } {
  const text = output.slice(-200000);
  const re = pattern ? new RegExp(pattern, "gim") : new RegExp(DEFAULT_SCORE);
  let last: string | null = null;
  for (const m of text.matchAll(re)) if (m[1] !== undefined) last = m[1];
  const n = last === null ? NaN : Number(last);
  if (Number.isFinite(n))
    // A number printed by a run that then crashed is not a result.
    return exitCode === 0
      ? { score: n, reading: "number" }
      : { score: null, reading: "none" };
  if (pattern) return { score: null, reading: "none" };
  return { score: exitCode === 0 ? 1 : 0, reading: "pass-fail" };
}
export function better(direction: Direction, a: number, b: number) {
  return direction === "max" ? a > b : a < b;
}
/** The best measured attempt so far, earliest first on a tie. */
export function bestOf(direction: Direction, attempts: Attempt[]) {
  let best: Attempt | null = null;
  for (const a of attempts) {
    if (a.score === null || a.status === "failed" || a.status === "running")
      continue;
    if (!best || better(direction, a.score, best.score!)) best = a;
  }
  return best;
}
const ERRORISH =
  /(?:\b[A-Za-z]*(?:Error|Exception)\b)|\b(error|exception|traceback|fail(?:ed|ure|ing)?|fatal|panic(?:ked)?|assert(?:ion)?|cannot|can't|unable|undefined|not found|no such|denied|timed out|timeout|killed|segfault|invalid)\b/i;
/**
 * A short name for a failure, the same for two runs that failed the same way.
 * Numbers, hashes, times and ids are folded (condense's `template`), so a
 * line number that moved or a different seed does not make it a new failure.
 * The last error lines are used: in a traceback the last one is the cause.
 */
export function failureSignature(output: string) {
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return "";
  // The header of a traceback says only that there is one.
  const errors = lines.filter(
    (l) => ERRORISH.test(l) && !/^Traceback \(most recent call last\)/.test(l),
  );
  const picked = errors.length ? errors.slice(-2) : lines.slice(-1);
  return picked
    .map((l) => template(l).replace(/\s+/g, " ").slice(0, 100))
    .join(" | ")
    .slice(0, 160);
}
/**
 * Whether the same failure has now survived three different states of the
 * work. Three runs of an unchanged folder are one state (that is the
 * repeat-call hint's business); three different changes that all end in the
 * same failure are patching a wrong idea. True once per signature.
 */
export function stuck(
  seen: Map<string, Set<string>>,
  signature: string,
  state: string,
) {
  if (!signature) return false;
  const states = seen.get(signature) ?? new Set<string>();
  const before = states.size;
  states.add(state);
  seen.set(signature, states);
  return before === 2 && states.size === 3;
}
const one = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);
const num = (n: number | null) =>
  n === null ? "no score" : String(Number(n.toPrecision(6)));
/**
 * What the model is shown of the record: the objective, the best attempt,
 * the bests before it and the last few that did not improve, with
 * failures that share a signature folded into one line and a count. The same
 * rows always give the same bytes.
 */
export function renderLedger(
  objective: Objective,
  attempts: Attempt[],
  opts: { top?: number; recent?: number } = {},
) {
  const top = opts.top ?? 3;
  const recent = opts.recent ?? 4;
  const out = [
    `OBJECTIVE (${objective.direction === "max" ? "higher is better" : "lower is better"}): ${one(objective.spec, SPEC_CHARS)}`,
    `SCORED BY: ${one(objective.command, 300)}`,
  ];
  const best = bestOf(objective.direction, attempts);
  const line = (a: Attempt) =>
    `#${a.n} ${num(a.score)}: ${one(a.hypothesis, HYPOTHESIS_CHARS)}` +
    (a.diff ? ` [${one(a.diff, 60)}]` : "");
  out.push(best ? `BEST: ${line(best)}` : "BEST: nothing measured yet");
  // The path the score took: attempts that were the best when they were
  // scored. One that was measured and did not beat the best belongs with the
  // things not to repeat, where its reason is shown, however close it came.
  const ranked = attempts
    .filter((a) => a !== best && a.score !== null && a.status === "improved")
    .sort((a, b) =>
      a.score === b.score
        ? a.n - b.n
        : better(objective.direction, a.score!, b.score!)
          ? -1
          : 1,
    )
    .slice(0, top);
  if (ranked.length)
    out.push("EARLIER BESTS:", ...ranked.map((a) => "- " + line(a)));
  // Not better, most recent last. A failure is keyed by its signature, so the
  // fourth attempt to hit the same wall is one line that says four.
  const groups = new Map<string, Attempt[]>();
  for (const a of attempts) {
    if (a === best || ranked.includes(a)) continue;
    if (a.status === "running" || a.status === "improved") continue;
    const key =
      a.status === "failed" && a.signature ? "sig:" + a.signature : "n:" + a.n;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const tail = [...groups.values()]
    .sort((x, y) => x.at(-1)!.n - y.at(-1)!.n)
    .slice(-recent);
  if (tail.length) {
    out.push("DID NOT IMPROVE (do not repeat):");
    for (const g of tail) {
      const a = g.at(-1)!;
      const what =
        a.status === "failed"
          ? `failed${
              g.length > 1
                ? ` x${g.length} (also #${g
                    .slice(0, -1)
                    .map((x) => x.n)
                    .join(", #")})`
                : ""
            }${a.signature ? ` [${a.signature}]` : ""}`
          : a.status === "abandoned"
            ? "abandoned"
            : `worse ${num(a.score)}`;
      out.push(
        `- #${a.n} ${what}: ${one(a.hypothesis, HYPOTHESIS_CHARS)}` +
          (a.why ? ` -- why: ${one(a.why, HYPOTHESIS_CHARS)}` : "") +
          (a.transcript ? ` (rounds: ${a.transcript})` : ""),
      );
    }
  }
  const open = attempts.find((a) => a.status === "running");
  if (open)
    out.push(`OPEN: #${open.n} ${one(open.hypothesis, HYPOTHESIS_CHARS)}`);
  const closed = attempts.filter((a) => a.status !== "running").length;
  out.push(`${closed} attempt${closed === 1 ? "" : "s"} closed.`);
  return out.join("\n");
}
// ---- the done-gate --------------------------------------------------------
export interface GateRun {
  command: string;
  exitCode: number | null;
  /** Checkpoint trees around the command, when the folder can be recorded. */
  before?: string;
  after?: string;
}
const CLAIMS =
  /\b(works(?: now| correctly| as expected)?|working now|fixed|passes|passing|tests? pass(?:es|ed)?|verified|confirmed|succeed(?:s|ed)|successful(?:ly)?|now runs|runs cleanly|is resolved|resolved the|improved the score|score (?:is|went|rose|improved))\b/i;
const ADMITS =
  /\b(unverified|not (?:been )?(?:verified|run|tested|checked)|untested|did(?: not|n't) (?:run|verify|test)|could(?: not|n't) (?:run|verify|test)|have(?: not|n't) (?:run|verified|tested)|was(?: not|n't) (?:run|verified|tested)|still fail(?:s|ing)?|exit(?:ed)?(?: with)?(?: code| status)? [1-9]\d*|non-zero|did not pass|does not pass|doesn't pass)\b/i;
/** Commands that only look. A non-zero exit from one is an answer, not a failure. */
const LOOKERS = new Set([
  "grep",
  "rg",
  "ag",
  "ls",
  "cat",
  "head",
  "tail",
  "find",
  "which",
  "type",
  "diff",
  "cmp",
  "test",
  "[",
  "stat",
  "wc",
  "file",
  "echo",
  "pwd",
  "sed",
  "awk",
  "sort",
  "uniq",
  "cut",
  "tree",
  "du",
  "df",
  "ps",
  "command",
]);
/** The program of the last step of a command line. */
function lastProgram(command: string) {
  const step = command.split(/&&|\|\||;|\n/).pop() ?? "";
  // A pipeline's status is its last stage, but what was run for its result
  // is the first: `pytest | tail` is a test run, not a tail.
  const words = step.split("|")[0].trim().split(/\s+/);
  while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))
    words.shift();
  return (words[0] ?? "").split("/").pop() ?? "";
}
/**
 * Hold a claim of success to what was run. Two failures, both of them a
 * model telling itself broken work is fine:
 *
 * - the last command that was run for its result failed, and the answer
 *   reports success without saying so;
 * - files changed, and nothing was run after the last change.
 *
 * It is a check on the claim, not on the work: an answer that says what was
 * not verified passes. One command that changes and checks in the same line
 * (`... && pytest`) counts as checked when it exits 0.
 */
export function doneGate(text: string, runs: GateRun[]): string[] {
  if (!runs.length || !CLAIMS.test(text) || ADMITS.test(text)) return [];
  const show = (c: string) => "`" + one(c, 120) + "`";
  const lastChange = runs.reduce(
    (at, r, i) => (r.before && r.after && r.before !== r.after ? i : at),
    -1,
  );
  if (lastChange >= 0) {
    const changer = runs[lastChange];
    const selfChecked =
      changer.exitCode === 0 &&
      /&&|;|\n/.test(changer.command) &&
      !LOOKERS.has(lastProgram(changer.command));
    const checkedAfter = runs
      .slice(lastChange + 1)
      .some((r) => r.exitCode === 0 && !LOOKERS.has(lastProgram(r.command)));
    if (!selfChecked && !checkedAfter)
      return [
        `Files were changed (last by ${show(changer.command)}) and nothing was run afterwards that could show the change works, but the answer reports success. Run the check and report its real result, or say plainly that the change was not verified.`,
      ];
  }
  const last = runs.at(-1)!;
  if (last.exitCode !== 0 && !LOOKERS.has(lastProgram(last.command)))
    return [
      `The last command (${show(last.command)}) ${last.exitCode === null ? "did not finish" : "exited " + last.exitCode}, but the answer reports success without saying so. Fix it and re-run, or report the failure as it is.`,
    ];
  return [];
}
