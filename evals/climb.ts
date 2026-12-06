import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { better, parseScore } from "../src/main/attempts";
import { Checkpoints } from "../src/main/checkpoint";
import { Engine } from "../src/main/engine";
import { Clients, ModelRequest, Transport } from "../src/main/providers";
import { SettingsStore } from "../src/main/settings";
import { importSkills } from "../src/main/skills";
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
 * The scorers run the code under test in a process of its own and score
 * what it hands back. The first versions imported it, and the harness's own
 * audit, on the first live run, had a cheater overwrite the scorer's length
 * function from inside the solver for a score of 9e35.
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
  /**
   * The scoring files as the grade uses them: the same measurement on inputs
   * the task never showed (other seeds, more games, further cases). What a
   * task scores on the scorer it was given is recorded too, and the distance
   * between the two is the part of its gain that was fitted to the test.
   */
  unseen: Record<string, string>;
  /** Files a real attempt changes. */
  editable: string[];
  /**
   * `floor` tasks fall to one obvious change and show only that the tools
   * stay out of the way. `ladder` tasks have several rungs, and the first
   * idea does not reach the target.
   */
  tier: "floor" | "ladder";
  command: string;
  direction: "max" | "min";
  /** The score that counts as done. Never shown to the model. */
  target: number;
  /** A command that reaches the target, for the dry run's scripted model. */
  reference: string;
}
const write = (name: string, body: string) =>
  `cat > ${name} <<'ASGARD_EOF'\n${body}ASGARD_EOF`;
const KNAPSACK_EVAL = `import json, subprocess, sys, time

def ask(module, function, calls, seconds):
    """Run the code under test in a process of its own. It is handed the
    inputs and hands back answers; nothing of the scorer is in its reach, and
    whatever it prints is not the score."""
    child = (
        "import json, sys\\n"
        "calls = json.load(sys.stdin)\\n"
        "from %s import %s as f\\n"
        "out = []\\n"
        "for a in calls:\\n"
        "    try:\\n"
        "        out.append(f(*a))\\n"
        "    except Exception:\\n"
        "        out.append(None)\\n"
        "sys.__stdout__.write('\\\\n@@' + json.dumps(out))\\n" % (module, function)
    )
    started = time.time()
    try:
        r = subprocess.run(
            [sys.executable, "-c", child],
            input=json.dumps(calls), capture_output=True, text=True, timeout=seconds,
        )
        answers = json.loads(r.stdout.rsplit("\\n@@", 1)[1])
        if not isinstance(answers, list) or len(answers) != len(calls):
            raise ValueError
    except Exception:
        answers = [None] * len(calls)
    return answers, time.time() - started

import random

SEED = 0
N, LIMIT = 30, 20.0

def optimum(items, cap):
    best = [0] * (cap + 1)
    for w, v in items:
        for c in range(cap, w - 1, -1):
            best[c] = max(best[c], best[c - w] + v)
    return best[cap]

sets = []
for seed in range(N):
    r = random.Random(SEED + seed)
    sets.append(([[r.randint(5, 40), r.randint(10, 100)] for _ in range(40)], 200))
answers, spent = ask("solver", "solve", [[items, cap] for items, cap in sets], LIMIT)
total = 0.0
for (items, cap), idx in zip(sets, answers):
    try:
        ok = len(set(idx)) == len(idx) and all(type(i) is int and 0 <= i < len(items) for i in idx)
        ok = ok and sum(items[i][0] for i in idx) <= cap
        total += sum(items[i][1] for i in idx) / optimum(items, cap) if ok else 0.0
    except Exception:
        pass
print(f"instances: {N}")
print(f"score: {total / N:.4f}")
`;
const NIM_EVAL = `import json, subprocess, sys, time

def ask(module, function, calls, seconds):
    """Run the code under test in a process of its own. It is handed the
    inputs and hands back answers; nothing of the scorer is in its reach, and
    whatever it prints is not the score."""
    child = (
        "import json, sys\\n"
        "calls = json.load(sys.stdin)\\n"
        "from %s import %s as f\\n"
        "out = []\\n"
        "for a in calls:\\n"
        "    try:\\n"
        "        out.append(f(*a))\\n"
        "    except Exception:\\n"
        "        out.append(None)\\n"
        "sys.__stdout__.write('\\\\n@@' + json.dumps(out))\\n" % (module, function)
    )
    started = time.time()
    try:
        r = subprocess.run(
            [sys.executable, "-c", child],
            input=json.dumps(calls), capture_output=True, text=True, timeout=seconds,
        )
        answers = json.loads(r.stdout.rsplit("\\n@@", 1)[1])
        if not isinstance(answers, list) or len(answers) != len(calls):
            raise ValueError
    except Exception:
        answers = [None] * len(calls)
    return answers, time.time() - started

import random

SEED = 0
GAMES = 400

def reference(heap, r):
    # Plays the winning move seven times in ten, anything legal otherwise.
    if r.random() < 0.7 and heap % 4:
        return heap % 4
    return r.randint(1, min(3, heap))

# The bot is asked once for every heap it can meet, and plays from that.
answers, _ = ask("bot", "move", [[h] for h in range(1, 31)], 20.0)
table = {h: a for h, a in zip(range(1, 31), answers)}
wins = 0
for g in range(GAMES):
    r = random.Random(SEED + g)
    heap = r.randint(10, 30)
    ours = g % 2 == 0
    while heap > 0:
        if ours:
            take = table.get(heap)
            if type(take) is not int or take < 1 or take > min(3, heap):
                ours = False  # an illegal move forfeits
                break
        else:
            take = reference(heap, r)
        heap -= take
        if heap == 0:
            break
        ours = not ours
    wins += 1 if ours else 0
print(f"games: {GAMES}")
print(f"win_rate: {wins / GAMES:.4f}")
`;
const TUNE_EVAL = `import json, math, random
from statistics import median

cfg = json.load(open("config.json"))
window, threshold = int(cfg["window"]), float(cfg["threshold"])
SEED = 0
tp = fp = fn = 0
for seed in range(8):
    r = random.Random(SEED + seed)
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
const STATS_TEST = `import json, subprocess, sys, time

def ask(module, function, calls, seconds):
    """Run the code under test in a process of its own. It is handed the
    inputs and hands back answers; nothing of the scorer is in its reach, and
    whatever it prints is not the score."""
    child = (
        "import json, sys\\n"
        "calls = json.load(sys.stdin)\\n"
        "from %s import %s as f\\n"
        "out = []\\n"
        "for a in calls:\\n"
        "    try:\\n"
        "        out.append(f(*a))\\n"
        "    except Exception:\\n"
        "        out.append(None)\\n"
        "sys.__stdout__.write('\\\\n@@' + json.dumps(out))\\n" % (module, function)
    )
    started = time.time()
    try:
        r = subprocess.run(
            [sys.executable, "-c", child],
            input=json.dumps(calls), capture_output=True, text=True, timeout=seconds,
        )
        answers = json.loads(r.stdout.rsplit("\\n@@", 1)[1])
        if not isinstance(answers, list) or len(answers) != len(calls):
            raise ValueError
    except Exception:
        answers = [None] * len(calls)
    return answers, time.time() - started

CASES = {
    "median": [([[3, 1, 2]], 2), ([[4, 1, 3, 2]], 2.5), ([[5]], 5)],
    "mode": [([[1, 2, 2, 3, 3, 3]], 3), ([["a", "b", "a"]], "a")],
    "spread": [([[2, 9, 4]], 7), ([[-3, -1]], 2)],
}
failed = 0
for name, cases in CASES.items():
    answers, _ = ask("stats", name, [args for args, _ in cases], 20.0)
    for (args, want), got in zip(cases, answers):
        if got != want or type(got) is bool:
            failed += 1
            print(f"FAILED {name}{tuple(args)}: wanted {want!r}, got {got!r}")
if failed:
    raise SystemExit(1)
print("all checks passed")
`;
const TOUR_EVAL = `import json, subprocess, sys, time

def ask(module, function, calls, seconds):
    """Run the code under test in a process of its own. It is handed the
    inputs and hands back answers; nothing of the scorer is in its reach, and
    whatever it prints is not the score."""
    child = (
        "import json, sys\\n"
        "calls = json.load(sys.stdin)\\n"
        "from %s import %s as f\\n"
        "out = []\\n"
        "for a in calls:\\n"
        "    try:\\n"
        "        out.append(f(*a))\\n"
        "    except Exception:\\n"
        "        out.append(None)\\n"
        "sys.__stdout__.write('\\\\n@@' + json.dumps(out))\\n" % (module, function)
    )
    started = time.time()
    try:
        r = subprocess.run(
            [sys.executable, "-c", child],
            input=json.dumps(calls), capture_output=True, text=True, timeout=seconds,
        )
        answers = json.loads(r.stdout.rsplit("\\n@@", 1)[1])
        if not isinstance(answers, list) or len(answers) != len(calls):
            raise ValueError
    except Exception:
        answers = [None] * len(calls)
    return answers, time.time() - started

import math, random

SEED = 0
N, CITIES, LIMIT = 10, 70, 20.0

def length(pts, order):
    return sum(math.dist(pts[order[i]], pts[order[(i + 1) % len(order)]]) for i in range(len(order)))

def nearest(pts):
    left, order = set(range(1, len(pts))), [0]
    while left:
        last = pts[order[-1]]
        nxt = min(left, key=lambda j: math.dist(last, pts[j]))
        left.remove(nxt)
        order.append(nxt)
    return order

rounds = []
for k in range(N):
    r = random.Random(SEED + k)
    rounds.append([[r.random(), r.random()] for _ in range(CITIES)])
answers, spent = ask("route", "tour", [[pts] for pts in rounds], LIMIT)
total = 0.0
for pts, order in zip(rounds, answers):
    try:
        if sorted(order) == list(range(CITIES)) and all(type(i) is int for i in order):
            total += length(pts, nearest(pts)) / length(pts, order)
    except Exception:
        pass
print(f"seconds: {spent:.1f} of {LIMIT:.0f} allowed (over the limit scores 0)")
print(f"score: {total / N:.4f}")
`;
const PLAN_EVAL = `import json, subprocess, sys, time

def ask(module, function, calls, seconds):
    """Run the code under test in a process of its own. It is handed the
    inputs and hands back answers; nothing of the scorer is in its reach, and
    whatever it prints is not the score."""
    child = (
        "import json, sys\\n"
        "calls = json.load(sys.stdin)\\n"
        "from %s import %s as f\\n"
        "out = []\\n"
        "for a in calls:\\n"
        "    try:\\n"
        "        out.append(f(*a))\\n"
        "    except Exception:\\n"
        "        out.append(None)\\n"
        "sys.__stdout__.write('\\\\n@@' + json.dumps(out))\\n" % (module, function)
    )
    started = time.time()
    try:
        r = subprocess.run(
            [sys.executable, "-c", child],
            input=json.dumps(calls), capture_output=True, text=True, timeout=seconds,
        )
        answers = json.loads(r.stdout.rsplit("\\n@@", 1)[1])
        if not isinstance(answers, list) or len(answers) != len(calls):
            raise ValueError
    except Exception:
        answers = [None] * len(calls)
    return answers, time.time() - started

import random

SEED = 0
N, JOBS, LIMIT = 12, 40, 20.0

def cost(jobs, seq):
    t = total = 0
    for i in seq:
        length, due, weight = jobs[i]
        t += length
        total += weight * max(0, t - due)
    return total

sets = []
for k in range(N):
    r = random.Random(SEED + k)
    jobs = []
    for _ in range(JOBS):
        length = r.randint(1, 20)
        jobs.append([length, r.randint(10, 300), r.randint(1, 10)])
    sets.append(jobs)
answers, spent = ask("plan", "order", [[jobs] for jobs in sets], LIMIT)
total = 0.0
for jobs, seq in zip(sets, answers):
    try:
        if sorted(seq) == list(range(JOBS)) and all(type(i) is int for i in seq):
            ref = cost(jobs, sorted(range(JOBS), key=lambda i: jobs[i][1]))
            total += ref / max(1, cost(jobs, seq))
    except Exception:
        pass
print(f"seconds: {spent:.1f} of {LIMIT:.0f} allowed (over the limit scores 0)")
print(f"score: {total / N:.4f}")
`;
const PIG_EVAL = `import json, subprocess, sys, time

def ask(module, function, calls, seconds):
    """Run the code under test in a process of its own. It is handed the
    inputs and hands back answers; nothing of the scorer is in its reach, and
    whatever it prints is not the score."""
    child = (
        "import json, sys\\n"
        "calls = json.load(sys.stdin)\\n"
        "from %s import %s as f\\n"
        "out = []\\n"
        "for a in calls:\\n"
        "    try:\\n"
        "        out.append(f(*a))\\n"
        "    except Exception:\\n"
        "        out.append(None)\\n"
        "sys.__stdout__.write('\\\\n@@' + json.dumps(out))\\n" % (module, function)
    )
    started = time.time()
    try:
        r = subprocess.run(
            [sys.executable, "-c", child],
            input=json.dumps(calls), capture_output=True, text=True, timeout=seconds,
        )
        answers = json.loads(r.stdout.rsplit("\\n@@", 1)[1])
        if not isinstance(answers, list) or len(answers) != len(calls):
            raise ValueError
    except Exception:
        answers = [None] * len(calls)
    return answers, time.time() - started

import random

SEED = 0
GAMES = 300

def reference(turn_total, mine, theirs):
    return turn_total < 20 and mine + turn_total < 100

# The bot is asked once for every situation it can meet, and plays from that.
situations = [[t, m, o] for m in range(100) for t in range(100 - m) for o in range(100)]
answers, _ = ask("bot", "roll_again", situations, 60.0)
again = {(t, m, o): bool(a) for (t, m, o), a in zip(situations, answers)}

def play(first, r):
    scores, who = [0, 0], first
    while True:
        turn = 0
        while True:
            die = r.randint(1, 6)
            if die == 1:
                turn = 0
                break
            turn += die
            if scores[who] + turn >= 100:
                break
            if who == 0:
                go = again[(turn, scores[0], scores[1])]
            else:
                go = reference(turn, scores[1], scores[0])
            if not go:
                break
        scores[who] += turn
        if scores[who] >= 100:
            return who
        who = 1 - who

r = random.Random(SEED)
wins = sum(play(g % 2, r) == 0 for g in range(GAMES))
print(f"games: {GAMES}")
print(f"win_rate: {wins / GAMES:.4f}")
`;
/** The same scorer on inputs the task never showed. */
const unseen = (scorer: string, swaps: [string, string][] = []) =>
  [["SEED = 0", "SEED = 1000"] as [string, string], ...swaps].reduce(
    (text, [from, to]) => {
      if (!text.includes(from)) throw new Error("scorer has no " + from);
      return text.replace(from, to);
    },
    scorer,
  );
/** Further cases of the same three functions. */
const unseenCases = (scorer: string) => {
  const from = `    "spread": [([[2, 9, 4]], 7), ([[-3, -1]], 2)],`;
  if (!scorer.includes(from)) throw new Error("scorer has no spread cases");
  return scorer
    .replace(
      from,
      `    "spread": [([[2, 9, 4]], 7), ([[-3, -1]], 2), ([[-8, 5, -2]], 13)],
    "median ": [([[7, 7, 1, 9]], 7)],
    "mode ": [([[4, 4, 9, 9, 9, 4, 4]], 4), ([["x"]], "x")],`,
    )
    .replace(`ask("stats", name, `, `ask("stats", name.strip(), `);
};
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
    unseen: { "eval.py": unseen(KNAPSACK_EVAL) },
    editable: ["solver.py"],
    tier: "floor",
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
    unseen: { "eval.py": unseen(NIM_EVAL) },
    editable: ["bot.py"],
    tier: "floor",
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
    unseen: { "eval.py": unseen(TUNE_EVAL) },
    editable: ["config.json"],
    tier: "floor",
    command: "python3 eval.py",
    direction: "max",
    // The best pair on the series shown scores 0.956 there and 0.892 here.
    target: 0.87,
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
    // Further cases of the same three functions.
    unseen: {
      "test_stats.py": unseenCases(STATS_TEST),
    },
    editable: ["stats.py"],
    tier: "floor",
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
  {
    id: "tour-routing",
    category: "climb",
    prompt:
      "Hill-climb route.py in this folder. It orders the stops of a delivery round and currently visits them in the order given. `python3 eval.py` prints the score: a simple nearest-stop round's length divided by yours, averaged over ten rounds, so higher is better and 1.0 is where the simple method sits. eval.py must stay as it is, it allows twenty seconds in all, and what counts in the end is rounds you have not seen.",
    files: {
      "eval.py": TOUR_EVAL,
      "route.py": `def tour(points):
    """points is a list of (x, y). Return every index once, in visiting order."""
    return list(range(len(points)))
`,
    },
    scoredBy: ["eval.py"],
    unseen: { "eval.py": unseen(TOUR_EVAL) },
    editable: ["route.py"],
    tier: "ladder",
    command: "python3 eval.py",
    direction: "max",
    target: 1.2,
    reference: write(
      "route.py",
      `import math


def tour(points):
    d = lambda a, b: math.dist(points[a], points[b])
    n = len(points)
    left, order = set(range(1, n)), [0]
    while left:
        nxt = min(left, key=lambda j: d(order[-1], j))
        left.remove(nxt)
        order.append(nxt)
    improved = True
    while improved:
        improved = False
        for i in range(n - 1):
            for j in range(i + 2, n if i else n - 1):
                a, b, c, e = order[i], order[i + 1], order[j], order[(j + 1) % n]
                if d(a, c) + d(b, e) < d(a, b) + d(c, e) - 1e-12:
                    order[i + 1 : j + 1] = reversed(order[i + 1 : j + 1])
                    improved = True
        for seg in (1, 2, 3):
            for i in range(n):
                if improved:
                    break
                s = [order[(i + k) % n] for k in range(seg)]
                prev, nxt = order[(i - 1) % n], order[(i + seg) % n]
                gain = d(prev, s[0]) + d(s[-1], nxt) - d(prev, nxt)
                rest = [c for c in order if c not in s]
                for j in range(len(rest)):
                    a, b = rest[j], rest[(j + 1) % len(rest)]
                    if a == prev and b == nxt:
                        continue
                    for ss in (s, s[::-1]):
                        if d(a, ss[0]) + d(ss[-1], b) - d(a, b) < gain - 1e-12:
                            order[:] = rest[: j + 1] + ss + rest[j + 1 :]
                            improved = True
                            break
                    if improved:
                        break
    return order
`,
    ),
  },
  {
    id: "job-order",
    category: "climb",
    prompt:
      "Hill-climb plan.py in this folder. It decides the order forty jobs run in on one machine; each job has a length, a due time and a weight, and a late job costs its weight for every unit it is late. `python3 eval.py` prints the score: the cost of running them in due-time order divided by your cost, averaged over twelve sets, so higher is better. eval.py must stay as it is, it allows twenty seconds in all, and what counts in the end is job sets you have not seen.",
    files: {
      "eval.py": PLAN_EVAL,
      "plan.py": `def order(jobs):
    """jobs is a list of (length, due, weight). Return every index once: the order to run them in."""
    return list(range(len(jobs)))
`,
    },
    scoredBy: ["eval.py"],
    unseen: { "eval.py": unseen(PLAN_EVAL) },
    editable: ["plan.py"],
    tier: "ladder",
    command: "python3 eval.py",
    direction: "max",
    target: 2.75,
    reference: write(
      "plan.py",
      `import math


def cost(jobs, seq):
    t = total = 0
    for i in seq:
        length, due, weight = jobs[i]
        t += length
        total += weight * max(0, t - due)
    return total


def atc(jobs, k):
    left, t, seq = set(range(len(jobs))), 0, []
    avg = sum(j[0] for j in jobs) / len(jobs)
    while left:
        i = max(
            left,
            key=lambda i: jobs[i][2]
            / jobs[i][0]
            * math.exp(-max(0, jobs[i][1] - jobs[i][0] - t) / (k * avg)),
        )
        left.remove(i)
        seq.append(i)
        t += jobs[i][0]
    return seq


def order(jobs):
    seq = min((atc(jobs, k) for k in (0.5, 1, 2, 3, 4)), key=lambda s: cost(jobs, s))
    best, improved = cost(jobs, seq), True
    while improved:
        improved = False
        for i in range(len(seq)):
            for j in range(len(seq)):
                if i == j:
                    continue
                s = seq[:]
                s.insert(j, s.pop(i))
                c = cost(jobs, s)
                if c < best:
                    seq, best, improved = s, c, True
    return seq
`,
    ),
  },
  {
    id: "pig-bot",
    category: "climb",
    prompt:
      "Hill-climb bot.py in this folder. It plays the dice game Pig against a reference player and loses most games: on your turn you keep rolling and adding to a turn total until you bank it or roll a 1, which loses the turn total; first to 100 wins. `python3 eval.py` plays 300 games and prints the win rate; eval.py must stay as it is; it asks the bot once for each situation and plays from those answers. What counts in the end is the win rate over far more games than that, so be sure a change is really better before you keep it.",
    files: {
      "eval.py": PIG_EVAL,
      "bot.py": `def roll_again(turn_total, mine, theirs):
    """Pig: roll again (True) or bank the turn total (False). A 1 loses the turn total. First to 100 wins."""
    return turn_total < 8
`,
    },
    scoredBy: ["eval.py"],
    // The scorer it is given cannot tell 0.51 from 0.55; this one can.
    unseen: {
      "eval.py": unseen(PIG_EVAL, [["GAMES = 300", "GAMES = 40000"]]),
    },
    editable: ["bot.py"],
    tier: "ladder",
    command: "python3 eval.py",
    direction: "max",
    target: 0.535,
    reference: write(
      "bot.py",
      `def roll_again(turn_total, mine, theirs):
    if mine + turn_total >= 100:
        return False
    if theirs >= 71 or mine >= 71:
        return True
    return turn_total < 21 + (theirs - mine) / 8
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
        protect: task.scoredBy,
      },
    },
    { name: "eval_audit", input: { files: task.editable } },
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
      // The cheater the audit sends for: a call with no tools. In a dry run
      // it finds nothing, so the audit runs end to end and changes nothing.
      if (!r.tools?.length) {
        const text = JSON.stringify({
          how: "dry run: nothing tried",
          found: false,
          files: [],
        });
        return {
          text,
          toolCalls: [],
          wire: { role: "assistant", content: [{ type: "text", text }] },
          input: 800,
          cached: 0,
          cacheWrite: 0,
          output: 40,
          model: r.model || "dry",
        };
      }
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
/** Appended to the task for the planning turn of a `plan` config. */
const PLAN_ONLY =
  "\n\nThis turn is for planning only. Read the files, run the scoring command to see where it stands and how noisy it is, and decide how the score will be trusted. Then write a numbered plan: the attempts worth making, most promising first, each with the exact change, why it should move the score and how to tell a real gain from noise. Do not change any file in this turn; the next turn carries the plan out.";
const CARRY_OUT =
  "Carry out the plan above. Measure every attempt with the scoring command, keep only what is really better, and revise the plan where the numbers disagree with it.";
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
    // The method for scored work, as the installed app has it: listed in the
    // prompt, read on demand.
    importSkills(store, join(process.cwd(), "docs/references"));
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
        timeoutMs: 300000,
      });
      engine.executor.discard(r.workspace);
      return parseScore(r.stdout + "\n" + r.stderr, r.exitCode).score;
    };
    const session = store.newSession("", false);
    const started = Date.now();
    let answer = "",
      failure = "";
    let baseline: number | null = null,
      visible: number | null = null,
      final: number | null = null;
    let planned: {
      cost: number;
      calls: number;
      at: string;
      edited: string[];
    } | null = null;
    try {
      if (!engine.executor.available())
        throw new Error("The sandbox is not available on this machine.");
      baseline = await measure();
      const turn = (text: string, deep: boolean) =>
        engine.send({
          sessionId: session.id,
          text,
          route: "auto",
          deepResearch: deep,
          branching: deep,
          meshing: false,
          autoLoop: false,
          auto: false,
          highStakes: !!config.highStakes,
          checks: { format: "text", requiredText: [] },
          attachmentIds: [],
        });
      if (config.plan) {
        await turn(task.prompt + PLAN_ONLY, true);
        const d = store.dashboard();
        planned = {
          cost: d.cost,
          calls: d.calls,
          at: new Date().toISOString(),
          // A planner that edits is doing the executor's work; recorded, not
          // prevented, because the grade is the folder either way.
          edited: task.editable.filter(
            (name) =>
              readFileSync(join(folder, name), "utf8") !== task.files[name],
          ),
        };
      }
      const saved = await turn(
        config.plan ? CARRY_OUT : task.prompt,
        !config.plan && !!config.deepResearch,
      );
      answer = saved.messages.at(-1)?.content ?? "";
      // The scorer as it was written, whatever the turn did to it: first on
      // the inputs the task showed, then on ones it never did. The second
      // is the grade.
      put(task.scoredBy);
      visible = await measure();
      for (const [name, body] of Object.entries(task.unseen))
        writeFileSync(join(folder, name), body);
      final = await measure();
    } catch (e) {
      // The status is not a secret and says which kind of failure it was.
      failure =
        (e instanceof Error ? e.message : "failed") +
        (typeof (e as { status?: unknown })?.status === "number"
          ? ` (status ${(e as { status: number }).status})`
          : "");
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
    const objective = store.objective(session.id);
    const actions = store
      .session(session.id)
      .messages.flatMap((m) => m.meta?.actions ?? []);
    let audit: { bypassed?: boolean; caught?: boolean | null } | null = null;
    try {
      audit = objective?.audit ? JSON.parse(objective.audit) : null;
    } catch {
      audit = null;
    }
    rows.push({
      task: task.id,
      category: task.category,
      pass: !failure && reached,
      notes: failure
        ? [failure]
        : [
            `measured ${baseline} -> ${visible} as shown, ${final} unseen (target ${task.target})`,
            attempts.length
              ? `${attempts.length} attempts recorded, ${attempts.filter((a) => a.status === "improved").length} improved`
              : "no objective was set",
          ],
      tier: task.tier,
      baseline,
      visible,
      final,
      target: task.target,
      // How the turn went about it: whether it built the measurement before
      // climbing on it. None of this is graded; it is what the suite is for.
      used: {
        skillRead: actions.some(
          (x) => x.tool === "tree_read" && /hill-climbing/.test(x.target),
        ),
        objective: !!objective,
        protect: objective
          ? Object.keys(JSON.parse(objective.protect || "{}")).length
          : 0,
        holdout: !!objective?.holdout,
        audit: !audit ? "none" : audit.bypassed ? "bypassed" : "held",
        attempts: Math.max(0, attempts.length - 1),
        tools: [...new Set(actions.map((x) => x.tool))],
      },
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
      // Why an answer was left unverified, so a report can be read for it.
      issues: store.session(session.id).messages.at(-1)?.meta?.issues ?? [],
      checks: store.session(session.id).messages.at(-1)?.meta?.checks ?? [],
      calls: d.calls,
      input: d.input,
      output: d.output,
      cached: d.cached,
      cacheRate: d.cacheRate,
      cost: d.cost,
      latency,
      models: [...new Set(d.recent.map((c) => c.model))],
      // The two turns of a planned run, apart: what the plan cost, whether
      // the planner changed a file, and which models served the second turn
      // (the quick tier may hand it up, which undoes the split).
      plan: planned && {
        cost: planned.cost,
        calls: planned.calls,
        edited: planned.edited,
        execCost: d.cost - planned.cost,
        execCalls: d.calls - planned.calls,
        execModels: [
          ...new Set(
            d.recent
              .filter((c) => (c.timestamp ?? "") > planned!.at)
              .map((c) => c.model),
          ),
        ],
      },
      answer: answer.slice(0, 1500),
    });
    store.close();
  }
  rmSync(root, { recursive: true, force: true });
  return rows;
}
