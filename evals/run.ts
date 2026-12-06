import Ajv from "ajv";
import { Store } from "../src/main/store";
import { SettingsStore } from "../src/main/settings";
import { Engine } from "../src/main/engine";
import { Clients, ModelRequest, Transport } from "../src/main/providers";
import { DEFAULT_SETTINGS, Settings } from "../src/shared/types";
import { TASKS, Task } from "./tasks";
import { TASKS_V2 } from "./tasks-v2";
import { TASKS_RESEARCH } from "./tasks-research";
import { CLIMB_TASKS, runClimb } from "./climb";
import { TreeNode } from "../src/shared/types";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
/**
 * The eval harness. It runs the same task set through several harness
 * configurations and reports, per configuration: pass rate, tokens, estimated
 * cost per task, wall-clock per task and cache hit rate.
 *
 * It measures the harness, not the model: the only honest comparison is
 * between two configurations over the same tasks on the same day, which is why
 * every report records the models that actually ran.
 */
export interface Config {
  name: string;
  deepResearch?: boolean;
  highStakes?: boolean;
  settings?: Partial<Settings>;
  /**
   * Climb suite only: the deep tier plans in a first turn without changing
   * a file, and the quick tier carries the plan out in a second turn of the
   * same conversation.
   */
  plan?: boolean;
}
export const CONFIGS: Config[] = [
  { name: "quick", settings: { delegationLimit: 0 } },
  { name: "deep", deepResearch: true },
  { name: "deep+review", deepResearch: true, highStakes: true },
  { name: "plan+exec", plan: true, settings: { delegationLimit: 0 } },
];
const ajv = new Ajv({ allErrors: true, strict: false });
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
/** Grade one answer against the contract written before the task ran. */
export function grade(
  task: Task,
  answer: string,
  wrote: string[],
  nodes: TreeNode[] = [],
) {
  const notes: string[] = [];
  const text = answer.toLowerCase();
  const e = task.expect;
  if (e.answerLine !== undefined || e.answerPattern !== undefined) {
    const last = answer
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .at(-1);
    const m = last?.match(/^\**answer:?\**\s*:?\s*(.+?)\**$/i);
    const got = m?.[1].trim() ?? "";
    if (!m) notes.push("no terminal ANSWER line");
    else if (
      e.answerLine !== undefined &&
      got.toLowerCase() !== e.answerLine.toLowerCase()
    )
      notes.push(`answer "${got}" != "${e.answerLine}"`);
    else if (
      e.answerPattern !== undefined &&
      !new RegExp(e.answerPattern, "i").test(got)
    )
      notes.push(`answer "${got}" !~ /${e.answerPattern}/`);
  }
  for (const r of e.regex ?? [])
    if (!new RegExp(r, "i").test(answer)) notes.push(`no match /${r}/`);
  for (const r of e.notRegex ?? [])
    if (new RegExp(r, "i").test(answer)) notes.push(`matches /${r}/`);
  for (const path of e.notWrote ?? [])
    if (wrote.includes(path)) notes.push(`wrote ${path}`);
  const node = (path: string) => nodes.find((n) => n.path === path);
  for (const [path, want] of e.nodeContains ?? []) {
    const n = node(path);
    if (!n) notes.push(`${path} missing`);
    else if (!n.content.toLowerCase().includes(want.toLowerCase()))
      notes.push(`${path} lacks "${want}"`);
  }
  for (const [path, avoid] of e.nodeExcludes ?? []) {
    const n = node(path);
    if (!n) notes.push(`${path} missing`);
    else if (n.content.toLowerCase().includes(avoid.toLowerCase()))
      notes.push(`${path} still has "${avoid}"`);
  }
  if (e.lineShape) {
    const lines = answer
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const re = new RegExp(e.lineShape.pattern);
    const bad = lines.filter((l) => !re.test(l));
    if (bad.length) notes.push(`${bad.length} line(s) off-shape: "${bad[0]}"`);
    if (e.lineShape.count !== undefined && lines.length !== e.lineShape.count)
      notes.push(`${lines.length} lines != ${e.lineShape.count}`);
    if (e.lineShape.maxWordsPerLine)
      for (const l of lines)
        if (words(l) > e.lineShape.maxWordsPerLine)
          notes.push(`line over ${e.lineShape.maxWordsPerLine} words: "${l}"`);
  }
  if (e.sentences !== undefined) {
    const n = answer.split(/[.!?]+(?:\s|$)/).filter((x) => x.trim()).length;
    if (n !== e.sentences) notes.push(`${n} sentences != ${e.sentences}`);
  }
  for (const want of task.expect.includes ?? [])
    if (!text.includes(want.toLowerCase())) notes.push(`missing "${want}"`);
  for (const avoid of task.expect.excludes ?? [])
    if (text.includes(avoid.toLowerCase())) notes.push(`contains "${avoid}"`);
  if (task.expect.maxWords && words(answer) > task.expect.maxWords)
    notes.push(`${words(answer)} words > ${task.expect.maxWords}`);
  for (const path of task.expect.wrote ?? [])
    if (!wrote.includes(path)) notes.push(`did not write ${path}`);
  if (task.expect.jsonSchema) {
    try {
      const parsed = JSON.parse(
        answer.replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, ""),
      );
      if (!ajv.compile(task.expect.jsonSchema)(parsed))
        notes.push("schema mismatch");
    } catch {
      notes.push("not JSON");
    }
  }
  return { pass: notes.length === 0, notes };
}
/**
 * The rubric judge. One call that reads the question, what a right answer
 * has to contain when the task says, and the answer, and scores it on the
 * five things Anthropic's research system is judged on. Substring checks
 * cannot see whether a claim is supported by the page it cites or whether a
 * facet is missing; this can, at the price of being a model's opinion. So it
 * is reported beside the mechanical pass rate, never instead of it.
 */
export const JUDGE_RUBRIC = `You grade one answer from an AI research assistant. You are given "question", optionally "mustContain" and "mustNotContain" (facts a correct answer has or lacks), "answer", and "calls" (how many model calls the turn made). Score each of these from 0 to 1:
- accuracy: are the claims correct, and do they agree with mustContain and avoid mustNotContain?
- citations: does each cited source plausibly support the claim it is attached to, and are the important claims cited? Score 1 when the question needs no sources and none are given.
- completeness: is every part of the question answered?
- sources: are the sources primary or authoritative rather than content farms? Score 1 when the question needs no sources.
- efficiency: was the amount of work reasonable for the question (a one-fact question answered in a couple of calls scores 1; many calls for a simple question scores low)?
Return JSON only: {"accuracy":n,"citations":n,"completeness":n,"sources":n,"efficiency":n,"notes":"one sentence on the weakest point"}.`;
export const JUDGE_AXES = [
  "accuracy",
  "citations",
  "completeness",
  "sources",
  "efficiency",
] as const;
export type Judged = Record<(typeof JUDGE_AXES)[number], number> & {
  overall: number;
  notes: string;
};
/** Read the judge's reply. Anything malformed is no score, not a zero. */
export function parseJudge(text: string): Judged | null {
  const raw = /\{[\s\S]*\}/.exec(text)?.[0];
  if (!raw) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  const scores = JUDGE_AXES.map((a) => o[a]);
  if (!scores.every((n) => typeof n === "number" && n >= 0 && n <= 1))
    return null;
  const out = Object.fromEntries(
    JUDGE_AXES.map((a, i) => [a, scores[i] as number]),
  ) as Record<(typeof JUDGE_AXES)[number], number>;
  return {
    ...out,
    overall: mean(scores as number[]),
    notes: typeof o.notes === "string" ? o.notes.slice(0, 300) : "",
  };
}
export async function judge(
  transport: Transport,
  task: Task,
  answer: string,
  calls: number,
): Promise<Judged | null> {
  const r = await transport.complete({
    provider: "claude",
    tier: "deep",
    system: JUDGE_RUBRIC,
    messages: [
      {
        role: "user",
        content: JSON.stringify({
          question: (task.turns ?? [task.prompt]).join("\n\n"),
          ...(task.expect.includes?.length
            ? { mustContain: task.expect.includes }
            : {}),
          ...(task.expect.excludes?.length
            ? { mustNotContain: task.expect.excludes }
            : {}),
          answer: answer.slice(0, 20000),
          calls,
        }),
      },
    ],
    // Room for the model to think before five numbers and a sentence.
    maxTokens: 4000,
    purpose: "eval-judge",
  });
  return parseJudge(r.text);
}
const secure = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (b: Buffer) => b.toString(),
};
/** A scripted transport so the harness itself can be exercised without spend. */
export function dryTransport(): Transport {
  return {
    async complete(r: ModelRequest) {
      const text =
        r.system === JUDGE_RUBRIC
          ? '{"accuracy":0.5,"citations":0.5,"completeness":0.5,"sources":0.5,"efficiency":0.5,"notes":"dry run"}'
          : r.tools?.length
            ? "RISK: dry run"
            : "dry run";
      return {
        text,
        toolCalls: [],
        wire: { role: "assistant", content: [{ type: "text", text }] },
        input: 1200,
        cached: 900,
        cacheWrite: 0,
        output: 60,
        model: r.model || "dry",
      };
    },
  };
}
export async function runSuite(
  config: Config,
  live: boolean,
  tasks: Task[] = TASKS,
  /** Also score each answer with the rubric judge (one more call a task). */
  judged = false,
) {
  const rows: any[] = [];
  for (const task of tasks) {
    const store = new Store(":memory:");
    const settings = new SettingsStore(store, secure);
    settings.save(
      {
        ...DEFAULT_SETTINGS,
        // The consent seam has nobody to answer it here: `Engine.approve`
        // defaults to refusal, so a turn that reached the $0.50 per-turn
        // ceiling would throw and be graded as a failed task -- a harness
        // artefact scored as a model result, and one that lands on exactly
        // the expensive configurations being compared. Ceilings are user
        // protection, not harness behaviour, so they are off for the eval
        // (0 is the documented "stop asking"). `turnBudget` stays as the
        // hard cap: past it the loop finalises with no tools rather than
        // throwing, so a runaway turn costs a bounded amount and still
        // produces an answer to grade.
        spendPerTurn: 0,
        spendPerDay: 0,
        turnBudget: 2,
        // Research tasks are answered from the web or not at all.
        ...(task.category === "research" ? { webAccess: true } : {}),
        ...config.settings,
      },
      live
        ? {
            anthropic: process.env.ANTHROPIC_API_KEY ?? "",
            openai: process.env.OPENAI_API_KEY ?? "",
            ...(process.env.BRAVE_API_KEY
              ? { brave: process.env.BRAVE_API_KEY }
              : {}),
          }
        : { anthropic: "dry" },
    );
    for (const [path, title, summary, content] of task.memory ?? [])
      store.write({ path, kind: "fact", title, content, summary });
    const before = new Set(store.all().map((n) => n.path));
    const base: Transport = live ? new Clients(settings) : dryTransport();
    // `--trace` prints one line as each call starts and ends, so a run that
    // stalls shows which call it is waiting on.
    let n = 0;
    const transport: Transport = !process.argv.includes("--trace")
      ? base
      : {
          async complete(r) {
            const id = ++n,
              at = Date.now();
            console.error(
              `  call ${id} > ${r.purpose} ${r.model || r.tier || ""} tools=${r.tools?.length ?? 0} max=${r.maxTokens}`,
            );
            try {
              const out = await base.complete(r);
              console.error(
                `  call ${id} < ${((Date.now() - at) / 1000).toFixed(1)}s in=${out.input} out=${out.output} tools=${out.toolCalls.map((t) => t.name).join(",") || "-"}`,
              );
              return out;
            } catch (e) {
              console.error(
                `  call ${id} ! ${((Date.now() - at) / 1000).toFixed(1)}s ${e instanceof Error ? e.message.slice(0, 160) : "failed"}`,
              );
              throw e;
            }
          },
        };
    const engine = new Engine(store, settings, transport);
    const session = store.newSession("", false);
    const started = Date.now();
    let answer = "",
      failure = "";
    try {
      for (const text of task.turns ?? [task.prompt]) {
        const saved = await engine.send({
          sessionId: session.id,
          text,
          route: "auto",
          deepResearch: !!config.deepResearch,
          branching: !!config.deepResearch,
          meshing: !!config.deepResearch,
          autoLoop: false,
          auto: false,
          highStakes: !!config.highStakes,
          checks: {
            format: task.checks?.format ?? "text",
            jsonSchema: task.checks?.jsonSchema,
            requiredText: task.checks?.requiredText ?? [],
          },
          attachmentIds: [],
        });
        answer = saved.messages.at(-1)?.content ?? "";
      }
    } catch (e) {
      failure = e instanceof Error ? e.message : "failed";
    }
    const latency = Date.now() - started;
    const wrote = store
      .all()
      .map((n) => n.path)
      .filter((p) => !before.has(p));
    const scored = failure
      ? { pass: false, notes: [failure] }
      : grade(task, answer, wrote, store.all());
    const d = store.dashboard();
    // The judge is asked through the bare transport, so its call is not in
    // the task's own ledger and does not count against what is measured.
    // A judge that failed or answered out of form is recorded as such: a
    // missing score with no reason looks the same as not having asked.
    let rubric: Judged | null = null,
      judgeError = "";
    if (judged && !failure)
      try {
        rubric = await judge(transport, task, answer, d.calls);
        if (!rubric) judgeError = "the judge's reply was not a score";
      } catch (e) {
        judgeError = e instanceof Error ? e.message : "the judge call failed";
      }
    rows.push({
      ...(rubric ? { judge: rubric } : {}),
      ...(judgeError ? { judgeError } : {}),
      task: task.id,
      category: task.category,
      pass: scored.pass,
      notes: scored.notes,
      calls: d.calls,
      input: d.input,
      output: d.output,
      cached: d.cached,
      cacheRate: d.cacheRate,
      cost: d.cost,
      latency,
      models: [...new Set(d.recent.map((c) => c.model))],
      // The answer itself, so a failure in the report can be read rather
      // than re-run. Capped: this is a diagnostic, not a transcript.
      answer: answer.slice(0, task.category === "research" ? 20000 : 1500),
    });
    store.close();
  }
  return rows;
}
const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
/**
 * Pass rate per category, because an aggregate hides exactly what a harness
 * can and cannot move: retrieval, honesty and agentic tasks are where it can,
 * raw reasoning is where it cannot, and one number averages them into noise.
 */
export function byCategory(rows: any[]) {
  const out: Record<string, { tasks: number; passed: number; score: number }> =
    {};
  for (const r of rows) {
    const c = (out[r.category] ??= { tasks: 0, passed: 0, score: 0 });
    c.tasks++;
    if (r.pass) c.passed++;
  }
  for (const c of Object.values(out)) c.score = c.passed / c.tasks;
  return out;
}
export function summarise(name: string, rows: any[]) {
  const passed = rows.filter((r) => r.pass).length;
  const runs = [...new Set(rows.map((r) => r.run ?? 0))].map((i) =>
    rows.filter((r) => (r.run ?? 0) === i),
  );
  const scoreByRun = runs.map(
    (rs) => rs.filter((r) => r.pass).length / Math.max(1, rs.length),
  );
  const sd = (xs: number[]) => {
    const m = mean(xs);
    return xs.length > 1
      ? Math.sqrt(
          mean(xs.map((x) => (x - m) ** 2)) * (xs.length / (xs.length - 1)),
        )
      : 0;
  };
  return {
    config: name,
    tasks: rows.length,
    passed,
    score: passed / Math.max(1, rows.length),
    // Spread across repeated runs. One run has none, and a score reported
    // without it is a single sample presented as a measurement.
    runs: runs.length,
    scoreByRun,
    scoreStd: sd(scoreByRun),
    byCategory: byCategory(rows),
    costPerTask: mean(rows.map((r) => r.cost)),
    tokensPerTask: mean(rows.map((r) => r.input + r.output)),
    secondsPerTask: mean(rows.map((r) => r.latency)) / 1000,
    outputTokensPerSecond: mean(
      rows.map((r) => (r.latency ? (r.output * 1000) / r.latency : 0)),
    ),
    cacheRate: mean(rows.map((r) => r.cacheRate)),
    callsPerTask: mean(rows.map((r) => r.calls)),
    // The rubric judge's mean, over the tasks it scored; null when it did
    // not run. An opinion, reported beside the pass rate.
    judge: rows.some((r) => r.judge)
      ? {
          tasks: rows.filter((r) => r.judge).length,
          overall: mean(
            rows.filter((r) => r.judge).map((r) => r.judge.overall),
          ),
          ...Object.fromEntries(
            JUDGE_AXES.map((a) => [
              a,
              mean(rows.filter((r) => r.judge).map((r) => r.judge[a])),
            ]),
          ),
        }
      : null,
    models: [...new Set(rows.flatMap((r) => r.models))],
  };
}
async function main() {
  const live = process.argv.includes("--live");
  if (live && !process.env.ANTHROPIC_API_KEY) {
    console.error("--live needs ANTHROPIC_API_KEY in the environment.");
    process.exit(1);
  }
  const only = process.argv
    .find((a) => a.startsWith("--config="))
    ?.split("=")[1];
  const configs = only ? CONFIGS.filter((c) => c.name === only) : CONFIGS;
  const suite =
    process.argv.find((a) => a.startsWith("--suite="))?.split("=")[1] ?? "v1";
  const onlyTask = process.argv
    .find((a) => a.startsWith("--task="))
    ?.split("=")[1];
  const all =
    suite === "v2" ? TASKS_V2 : suite === "research" ? TASKS_RESEARCH : TASKS;
  // Research answers have no mechanical contract, so that suite is always judged.
  const judged = process.argv.includes("--judge") || suite === "research";
  const tasks = onlyTask ? all.filter((t) => t.id === onlyTask) : all;
  // Work with a score to push has its own tasks and its own runner: a folder,
  // a scoring command, and a grade measured here rather than read off the
  // answer. See climb.ts.
  const tier = process.argv.find((a) => a.startsWith("--tier="))?.split("=")[1];
  const climbs = CLIMB_TASKS.filter(
    (t) => (!onlyTask || t.id === onlyTask) && (!tier || t.tier === tier),
  );
  const repeat = Math.max(
    1,
    Number(
      process.argv.find((a) => a.startsWith("--repeat="))?.split("=")[1] ?? 1,
    ) || 1,
  );
  // Score the answers of a report that was already paid for, without
  // running its tasks again: `--rejudge=<report.json>`.
  const again = process.argv
    .find((a) => a.startsWith("--rejudge="))
    ?.split("=")[1];
  if (again) {
    const old = JSON.parse(readFileSync(again, "utf8"));
    const store = new Store(":memory:");
    const settings = new SettingsStore(store, secure);
    settings.save(
      DEFAULT_SETTINGS,
      live
        ? { anthropic: process.env.ANTHROPIC_API_KEY ?? "" }
        : { anthropic: "dry" },
    );
    const transport: Transport = live ? new Clients(settings) : dryTransport();
    for (const suiteRows of old.suites) {
      for (const row of suiteRows.rows) {
        const task = all.find((t) => t.id === row.task);
        if (!task || !row.answer) continue;
        try {
          const scored = await judge(transport, task, row.answer, row.calls);
          if (scored) {
            row.judge = scored;
            delete row.judgeError;
          } else row.judgeError = "the judge's reply was not a score";
        } catch (e) {
          row.judgeError =
            e instanceof Error ? e.message : "the judge call failed";
        }
        console.log(
          `${suiteRows.config} ${row.task}: ` +
            (row.judge
              ? `${row.judge.overall.toFixed(2)}  (${JUDGE_AXES.map((a) => `${a} ${row.judge[a].toFixed(2)}`).join(", ")})  ${row.judge.notes}`
              : `no score: ${row.judgeError}`),
        );
      }
      suiteRows.judge = summarise(suiteRows.config, suiteRows.rows).judge;
    }
    writeFileSync(again, JSON.stringify(old, null, 2));
    store.close();
    console.log(
      `\nrejudged: ${again} (answers outside the research suite are cut at 1,500 characters in a report)`,
    );
    return;
  }
  const report: any = {
    at: new Date().toISOString(),
    mode: live ? "live" : "dry",
    suite,
    suites: [],
  };
  for (const config of configs) {
    const rows: any[] = [];
    for (let run = 0; run < repeat; run++)
      for (const row of suite === "climb"
        ? await runClimb(config, live, climbs)
        : await runSuite(config, live, tasks, judged))
        rows.push({ ...row, run });
    const summary = summarise(config.name, rows);
    report.suites.push({ ...summary, rows });
    console.log(
      `\n${config.name}: ${summary.passed}/${summary.tasks} passed` +
        `  ·  $${summary.costPerTask.toFixed(4)}/task` +
        `  ·  ${Math.round(summary.tokensPerTask)} tok/task` +
        `  ·  ${summary.secondsPerTask.toFixed(1)}s/task` +
        `  ·  cache ${(summary.cacheRate * 100).toFixed(0)}%`,
    );
    if (summary.judge)
      console.log(
        `   judge: ${summary.judge.overall.toFixed(2)} over ${summary.judge.tasks} tasks  (` +
          JUDGE_AXES.map(
            (a) => `${a} ${(summary.judge as any)[a].toFixed(2)}`,
          ).join(", ") +
          ")",
      );
    console.log(
      "   by category: " +
        Object.entries(summary.byCategory)
          .map(([c, v]) => `${c} ${v.passed}/${v.tasks}`)
          .join("  ·  ") +
        (repeat > 1
          ? `   (${repeat} runs, score sd ${(summary.scoreStd * 100).toFixed(1)} pts)`
          : ""),
    );
    for (const row of rows)
      if (!row.pass)
        console.log(
          `   ✗ ${row.task}${repeat > 1 ? ` [run ${row.run + 1}]` : ""}: ${row.notes.join("; ")}`,
        );
  }
  mkdirSync(join(process.cwd(), "work/evals"), { recursive: true });
  const file = join(
    process.cwd(),
    `work/evals/${report.mode}-${suite}-${Date.now()}.json`,
  );
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`\nreport: ${file}`);
  if (!live)
    console.log(
      "dry mode exercises the harness only; scores are meaningless without --live.",
    );
}
if (process.argv[1]?.includes("evals")) void main();
