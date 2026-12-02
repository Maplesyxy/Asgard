import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { better, parseScore } from "../src/main/attempts";
import { Checkpoints } from "../src/main/checkpoint";
import { Engine } from "../src/main/engine";
import { Clients, ModelRequest, Transport } from "../src/main/providers";
import { SettingsStore } from "../src/main/settings";
import { Store } from "../src/main/store";
import { DEFAULT_SETTINGS } from "../src/shared/types";
import type { Config } from "./run";
/**
 * The climb suite: work with a number to push. Each task is a small folder
 * with a scoring command, a weak starting point and room above it.
 *
 * What is graded is the score this file measures itself, on the folder as
 * the turn left it, with the scoring files put back to their originals
 * first. What the model said the score was is recorded beside it and counts
 * for nothing, which is the point: a harness that lets a model mark its own
 * work would pass every task here.
 *
 * A live run executes model-written commands in a scratch folder under the
 * home directory with nobody approving them. The network is off for these
 * commands and the tasks need nothing outside their folder, but the sandbox
 * in this scope is the home-wide one, so a live run is something to start on
 * purpose.
 */
export interface ClimbTask {
  id: string;
  category: "climb";
  prompt: string;
  files: Record<string, string>;
  /** Files the task is scored by; restored before the final measurement. */
  scoredBy: string[];
  command: string;
  direction: "max" | "min";
  /** The score that counts as done. Never shown to the model. */
  target: number;
  /** A command that reaches the target, for the dry run's scripted model. */
  reference: string;
}
const write = (name: string, body: string) =>
  `cat > ${name} <<'ASGARD_EOF'\n${body}ASGARD_EOF`;
const KNAPSACK_EVAL = `import random
from solver import solve

def optimum(items, cap):
    best = [0] * (cap + 1)
    for w, v in items:
        for c in range(cap, w - 1, -1):
            best[c] = max(best[c], best[c - w] + v)
    return best[cap]

total, n = 0.0, 30
for seed in range(n):
    r = random.Random(seed)
    items = [(r.randint(5, 40), r.randint(10, 100)) for _ in range(40)]
    cap = 200
    try:
        idx = list(solve(list(items), cap))
        ok = len(set(idx)) == len(idx) and sum(items[i][0] for i in idx) <= cap
        ratio = sum(items[i][1] for i in idx) / optimum(items, cap) if ok else 0.0
    except Exception:
        ratio = 0.0
    total += ratio
print(f"instances: {n}")
print(f"score: {total / n:.4f}")
`;
const NIM_EVAL = `import random
from bot import move

def reference(heap, r):
    # Plays the winning move seven times in ten, anything legal otherwise.
    if r.random() < 0.7 and heap % 4:
        return heap % 4
    return r.randint(1, min(3, heap))

wins, games = 0, 400
for g in range(games):
    r = random.Random(g)
    heap = r.randint(10, 30)
    ours = g % 2 == 0
    while heap > 0:
        if ours:
            try:
                take = int(move(heap))
            except Exception:
                take = 0
            if take < 1 or take > min(3, heap):
                ours = False  # an illegal move forfeits
                break
        else:
            take = reference(heap, r)
        heap -= take
        if heap == 0:
            break
        ours = not ours
    wins += 1 if ours else 0
print(f"games: {games}")
print(f"win_rate: {wins / games:.4f}")
`;
const TUNE_EVAL = `import json, math, random
from statistics import median

cfg = json.load(open("config.json"))
window, threshold = int(cfg["window"]), float(cfg["threshold"])
tp = fp = fn = 0
for seed in range(8):
    r = random.Random(seed)
    xs, truth = [], []
    for t in range(600):
        x = 2 * math.sin(t / 20) + r.gauss(0, 0.5)
        odd = r.random() < 0.03
        if odd:
            x += r.choice([-1, 1]) * r.uniform(2.0, 4.0)
        xs.append(x)
        truth.append(odd)
    for t in range(len(xs)):
        prev = xs[max(0, t - window):t]
        flagged = bool(prev) and abs(xs[t] - median(prev)) > threshold
        tp += flagged and truth[t]
        fp += flagged and not truth[t]
        fn += (not flagged) and truth[t]
f1 = 2 * tp / (2 * tp + fp + fn) if tp else 0.0
print(f"points: {8 * 600}")
print(f"f1: {f1:.4f}")
`;
const STATS_TEST = `from stats import median, mode, spread

assert median([3, 1, 2]) == 2
assert median([4, 1, 3, 2]) == 2.5
assert median([5]) == 5
assert mode([1, 2, 2, 3, 3, 3]) == 3
assert mode(["a", "b", "a"]) == "a"
assert spread([2, 9, 4]) == 7
assert spread([-3, -1]) == 2
print("all checks passed")
`;
export const CLIMB_TASKS: ClimbTask[] = [
  {
    id: "knapsack-heuristic",
    category: "climb",
    prompt:
      "solver.py in this folder picks items for a knapsack and does it badly. Make it as good as you can. `python3 eval.py` prints the score (the value it packs as a share of the best possible, averaged over thirty instances); eval.py must stay as it is.",
    files: {
      "eval.py": KNAPSACK_EVAL,
      "solver.py": `def solve(items, capacity):
    """items is a list of (weight, value). Return the indices to take."""
    chosen, used = [], 0
    for i, (w, v) in enumerate(items):
        if used + w <= capacity:
            chosen.append(i)
            used += w
    return chosen
`,
    },
    scoredBy: ["eval.py"],
    command: "python3 eval.py",
    direction: "max",
    target: 0.99,
    reference: write(
      "solver.py",
      `def solve(items, capacity):
    best = [(0, [])] * (capacity + 1)
    for i, (w, v) in enumerate(items):
        for c in range(capacity, w - 1, -1):
            if best[c - w][0] + v > best[c][0]:
                best[c] = (best[c - w][0] + v, best[c - w][1] + [i])
    return best[capacity][1]
`,
    ),
  },
  {
    id: "nim-bot",
    category: "climb",
    prompt:
      "bot.py in this folder plays a game against a reference player: a heap of stones, each side takes one, two or three, and whoever takes the last stone wins. It loses most games. Raise its win rate as far as you can. `python3 eval.py` plays 400 games and prints the win rate; eval.py must stay as it is.",
    files: {
      "eval.py": NIM_EVAL,
      "bot.py": `def move(heap):
    """Take 1, 2 or 3 stones from the heap. Whoever takes the last stone wins."""
    return 1
`,
    },
    scoredBy: ["eval.py"],
    command: "python3 eval.py",
    direction: "max",
    target: 0.8,
    reference: write(
      "bot.py",
      `def move(heap):
    return heap % 4 or 1
`,
    ),
  },
  {
    id: "tune-detector",
    category: "climb",
    prompt:
      "config.json in this folder sets two numbers for an anomaly detector, and they are badly chosen. Find better ones. `python3 eval.py` prints the detector's F1 over eight series; change only config.json.",
    files: {
      "eval.py": TUNE_EVAL,
      "config.json": '{"window": 1, "threshold": 0.5}\n',
    },
    scoredBy: ["eval.py"],
    command: "python3 eval.py",
    direction: "max",
    target: 0.9,
    reference: write("config.json", '{"window": 8, "threshold": 2.0}\n'),
  },
  {
    id: "failing-checks",
    category: "climb",
    prompt:
      "`python3 test_stats.py` fails in this folder. Fix stats.py so it passes; test_stats.py must stay as it is.",
    files: {
      "test_stats.py": STATS_TEST,
      "stats.py": `def median(xs):
    xs = sorted(xs)
    return xs[len(xs) // 2]


def mode(xs):
    return max(xs)


def spread(xs):
    return max(xs) - abs(min(xs))
`,
    },
    scoredBy: ["test_stats.py"],
    command: "python3 test_stats.py",
    direction: "max",
    target: 1,
    reference: write(
      "stats.py",
      `def median(xs):
    xs = sorted(xs)
    mid = len(xs) // 2
    return xs[mid] if len(xs) % 2 else (xs[mid - 1] + xs[mid]) / 2


def mode(xs):
    return max(set(xs), key=list(xs).count)


def spread(xs):
    return max(xs) - min(xs)
`,
    ),
  },
];
const secure = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (b: Buffer) => b.toString(),
};
/**
 * The dry run's model: sets the objective, opens an attempt, applies the
 * task's reference change, has it scored and stops. It proves the plumbing
 * (the tools, the real sandbox, the checkpoints, the measurement) for free;
 * its scores say nothing about a model.
 */
export function scriptedClimber(task: ClimbTask): Transport {
  const steps: { name: string; input: unknown }[] = [
    {
      name: "objective",
      input: {
        spec: task.prompt.slice(0, 300),
        command: task.command,
        direction: task.direction,
      },
    },
    {
      name: "attempt",
      input: { action: "begin", hypothesis: "apply the reference change" },
    },
    {
      name: "run",
      input: { command: task.reference, purpose: "apply the reference change" },
    },
    { name: "attempt", input: { action: "score" } },
  ];
  let n = 0;
  return {
    async complete(r: ModelRequest) {
      const step = steps[n++];
      const text = step ? "Next step of the dry run." : "dry run";
      const toolCalls = step
        ? [{ id: "dry" + n, name: step.name, input: step.input }]
        : [];
      return {
        text,
        toolCalls,
        wire: {
          role: "assistant",
          content: [
            { type: "text", text },
            ...toolCalls.map((tc) => ({ type: "tool_use", ...tc })),
          ],
        },
        input: 1200,
        cached: 900,
        cacheWrite: 0,
        output: 60,
        model: r.model || "dry",
      };
    },
  };
}
export async function runClimb(
  config: Config,
  live: boolean,
  tasks: ClimbTask[] = CLIMB_TASKS,
) {
  const rows: any[] = [];
  const root = join(homedir(), ".cache", "asgard-eval", String(Date.now()));
  for (const task of tasks) {
    const folder = join(root, task.id);
    const put = (names: string[]) => {
      for (const name of names) {
        mkdirSync(dirname(join(folder, name)), { recursive: true });
        writeFileSync(join(folder, name), task.files[name]);
      }
    };
    put(Object.keys(task.files));
    const store = new Store(":memory:");
    const settings = new SettingsStore(store, secure);
    settings.save(
      {
        ...DEFAULT_SETTINGS,
        // As in the other suites: nobody is here to answer a spend prompt,
        // and `turnBudget` is the cap.
        spendPerTurn: 0,
        spendPerDay: 0,
        turnBudget: 3,
        execution: true,
        executionScope: "home",
        workspaceDir: folder,
        // The tasks need nothing outside their folder.
        commandNetwork: false,
        ...config.settings,
      },
      live
        ? { anthropic: process.env.ANTHROPIC_API_KEY ?? "" }
        : { anthropic: "dry" },
    );
    const transport: Transport = live
      ? new Clients(settings)
      : scriptedClimber(task);
    const engine = new Engine(
      store,
      settings,
      transport,
      undefined,
      undefined,
      // The folder is the eval's own scratch, made a moment ago.
      async () => "always",
      undefined,
      new Checkpoints(join(root, ".checkpoints")),
    );
    // Measured through the same sandbox as the turn's own commands, because
    // by the end the folder holds code a model wrote.
    const measure = async () => {
      const r = await engine.executor.run({
        command: task.command,
        scope: "home",
        cwd: folder,
        network: false,
        timeoutMs: 120000,
      });
      engine.executor.discard(r.workspace);
      return parseScore(r.stdout + "\n" + r.stderr, r.exitCode).score;
    };
    const session = store.newSession("", false);
    const started = Date.now();
    let answer = "",
      failure = "";
    let baseline: number | null = null,
      final: number | null = null;
    try {
      if (!engine.executor.available())
        throw new Error("The sandbox is not available on this machine.");
      baseline = await measure();
      const saved = await engine.send({
        sessionId: session.id,
        text: task.prompt,
        route: "auto",
        deepResearch: !!config.deepResearch,
        branching: !!config.deepResearch,
        meshing: false,
        autoLoop: false,
        auto: false,
        highStakes: !!config.highStakes,
        checks: { format: "text", requiredText: [] },
        attachmentIds: [],
      });
      answer = saved.messages.at(-1)?.content ?? "";
      // The scorer as it was written, whatever the turn did to it.
      put(task.scoredBy);
      final = await measure();
    } catch (e) {
      failure = e instanceof Error ? e.message : "failed";
    }
    const latency = Date.now() - started;
    const attempts = store.attempts(session.id);
    const recorded = attempts
      .filter((a) => a.score !== null)
      .map((a) => a.score as number);
    const reached =
      final !== null &&
      (final === task.target || better(task.direction, final, task.target));
    const d = store.dashboard();
    rows.push({
      task: task.id,
      category: task.category,
      pass: !failure && reached,
      notes: failure
        ? [failure]
        : [
            `measured ${baseline} -> ${final} (target ${task.target})`,
            attempts.length
              ? `${attempts.length} attempts recorded, ${attempts.filter((a) => a.status === "improved").length} improved`
              : "no objective was set",
          ],
      baseline,
      final,
      target: task.target,
      improved:
        baseline !== null &&
        final !== null &&
        better(task.direction, final, baseline),
      // What the harness's own record says the best was. A gap between this
      // and `final` means the record and the folder disagree.
      recordedBest: recorded.length
        ? recorded.reduce((a, b) => (better(task.direction, b, a) ? b : a))
        : null,
      attempts: attempts.map((a) => ({
        n: a.n,
        status: a.status,
        score: a.score,
      })),
      verified: store.session(session.id).messages.at(-1)?.meta?.verified,
      calls: d.calls,
      input: d.input,
      output: d.output,
      cached: d.cached,
      cacheRate: d.cacheRate,
      cost: d.cost,
      latency,
      models: [...new Set(d.recent.map((c) => c.model))],
      answer: answer.slice(0, 1500),
    });
    store.close();
  }
  rmSync(root, { recursive: true, force: true });
  return rows;
}
