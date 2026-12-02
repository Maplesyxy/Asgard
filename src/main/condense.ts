/**
 * Rules-first compression of a command's output, with no model.
 *
 * A build log, a test run or a container's log is mostly repetition and
 * ceremony around a few lines that matter, and the lines that matter are
 * the ones a reader looks for: errors, verdicts, paths, the terms of the
 * command itself. The engine used to let such an output in whole below
 * `toolOutputTokens`, cut it to its head above that (losing an error at
 * line 400), and above three times the limit pay a worker call to digest
 * it. This module runs first and leaves the digest for what rules cannot
 * shrink.
 *
 * The pipeline follows squeez (claudioemmanuel/squeez, Apache-2.0; its
 * bench puts the same rules at 83.5% reduction under a real tokenizer on
 * build and test fixtures, under 7 ms at p95): exact and near-duplicate
 * detection against earlier outputs of the turn, repeated lines and
 * near-identical "template" lines collapsed to one with a count, relevance-
 * ranked truncation that keeps signal lines rather than the head, an
 * identifier factsheet so a hash or version dropped with its line still
 * arrives, and a net-win gate that passes an output through untouched when
 * compressing would save less than the marker costs. Everything is a pure
 * function of the text, so the same output always gives the same bytes.
 *
 * What it is not: it does not understand the task. A line it drops is one
 * `tree_read` away, because the engine files the original beside the
 * condensed result whenever a rule fired.
 */
export interface CondenseOptions {
  /** The command that produced the text; its terms count as relevant. */
  command?: string;
  /** Earlier outputs of this turn, most recent last, for duplicate detection. */
  prior?: string[];
  /** Target size in estimated tokens; relevance truncation runs only above it. */
  limit: number;
}
export interface Condensed {
  text: string;
  /** Estimated tokens before and after. */
  before: number;
  after: number;
  /** Rules that changed something, in the order they ran. Empty: untouched. */
  applied: string[];
  /** Identifiers carried over from dropped text. */
  ids: string[];
  /**
   * On a reduction of nine tenths or more: the share of navigation anchors
   * (paths, file:line references, error markers, test verdicts) of the
   * original that survive. Null when the reduction was smaller.
   */
  anchors: number | null;
}
/** The marker itself costs this much; below it, compressing is a loss. */
export const NET_WIN_TOKENS = 24;
/** Under this share of surviving anchors the caller should keep the original close. */
export const ANCHOR_FLOOR = 0.7;
const PRIOR_WINDOW = 16;
const MAX_IDS = 16;
const MAX_IDS_CHARS = 256;
const SIGNAL =
  /\b(error|errors|fail|failed|failure|failing|fatal|panic|panicked|exception|traceback|warning|warn|denied|refused|not found|missing|unexpected|cannot|can't|unable|invalid|timeout|timed out|abort|aborted|killed|segfault|assert|assertion|exit code|exited)\b/i;
/** A failing verdict is signal; a passing one is the noise a test run is mostly made of. */
const ALARM = /(\b(FAIL|FAILED|ERROR)\b|✖|✗)/;
const PASSED = /(\b(PASS|PASSED|OK)\b|✓|✔)/;
const PATH_REF =
  /(?:^|[\s"'(])((?:\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)+(?::\d+(?::\d+)?)?)/;
const FILE_LINE = /\b[\w./-]+\.\w{1,6}:\d+\b/;
/**
 * Tokens by content class rather than one rule for everything. Dense tool
 * output (JSON, tables, hashes, paths) runs near two characters a token on
 * current tokenizers; prose runs near 3.7; the mixed case is estimated by
 * character class. `store.tokens` (bytes / 3) stays the rule for memory
 * nodes and prompts, where the mix is prose-heavy and the cost of being
 * wrong is small; here the estimate decides what gets cut.
 */
export function tokenEstimate(text: string): number {
  const n = text.length;
  if (!n) return 0;
  let letters = 0,
    digits = 0,
    spaces = 0,
    cjk = 0,
    other = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) letters++;
    else if (c >= 48 && c <= 57) digits++;
    else if (c === 32 || c === 10 || c === 9 || c === 13) spaces++;
    else if (c >= 0x2e80) cjk++;
    else other++;
  }
  const proseShare = (letters + spaces) / n;
  if (proseShare >= 0.88 && cjk === 0) return Math.ceil(n / 3.7);
  if (proseShare <= 0.55) return Math.ceil(n / 2);
  return Math.ceil(
    letters / 4.4 + digits / 2.2 + spaces / 6 + other / 1.4 + cjk,
  );
}
/** Lines that differ only by a timestamp, a hash, an id or a number share a template. */
export function template(line: string): string {
  return line
    .replace(
      /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g,
      "⟨ts⟩",
    )
    .replace(/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, "⟨time⟩")
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      "⟨uuid⟩",
    )
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi, "⟨hex⟩")
    .replace(
      /(?<!\d)\d+(?:\.\d+)?\s?(?:ms|s|m|h|ns|µs|us|kb|mb|gb|kib|mib|gib|b|%)\b/gi,
      "⟨n⟩",
    )
    .replace(/(?<!\d)\d+(?:\.\d+)*(?!\d)/g, "⟨n⟩");
}
function trigrams(text: string) {
  const set = new Set<string>();
  const s = text.replace(/\s+/g, " ");
  for (let i = 0; i + 3 <= s.length; i++) set.add(s.slice(i, i + 3));
  return set;
}
function jaccard(a: Set<string>, b: Set<string>) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 1;
}
const COMMON = new Set(
  "the a an to of in on for and or with from by at as is are be this that it into out run test build npm npx node python pip git cargo make sh bash".split(
    " ",
  ),
);
function commandTerms(command: string) {
  return new Set(
    command
      .split(/[^\w./-]+/)
      .map((w) => w.toLowerCase())
      .filter((w) => w.length >= 3 && !COMMON.has(w) && !w.startsWith("-")),
  );
}
function relevance(line: string, terms: Set<string>) {
  let score = 0;
  if (SIGNAL.test(line)) score += 5;
  if (ALARM.test(line)) score += 3;
  else if (PASSED.test(line)) score += 1;
  if (FILE_LINE.test(line)) score += 3;
  else if (PATH_REF.test(line)) score += 2;
  const lower = line.toLowerCase();
  for (const t of terms) if (lower.includes(t)) score += 2;
  if (/^\s*(at |\^|~|\|)/.test(line)) score += 1; // stack frames, carets
  return score;
}
const ID_RES: [RegExp, (m: string) => boolean][] = [
  [
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    () => true,
  ],
  [/\b[0-9a-f]{7,40}\b/gi, (m) => /\d/.test(m) && /[a-f]/i.test(m)],
  [/\bv?\d+\.\d+\.\d+(?:[-+][\w.]+)?\b/g, () => true],
  [/\b[A-Z][A-Z0-9]{1,9}-\d{1,6}\b/g, () => true],
  [/\b\d{6,}\b/g, () => true],
];
/** Identifiers in `dropped` that no longer appear in `kept`. */
export function identifiers(dropped: string, kept: string): string[] {
  const out: string[] = [];
  let chars = 0;
  const seen = new Set<string>();
  for (const [re, ok] of ID_RES) {
    for (const m of dropped.match(re) ?? []) {
      if (seen.has(m) || !ok(m) || kept.includes(m)) continue;
      seen.add(m);
      if (out.length >= MAX_IDS || chars + m.length + 2 > MAX_IDS_CHARS)
        return out;
      out.push(m);
      chars += m.length + 2;
    }
  }
  return out;
}
/**
 * The anchors a reader navigates by: file:line references anywhere, and
 * paths and the head of any line that reports an error or a failure. A
 * path on an ordinary progress line (a crate being compiled, a test that
 * passed) is not one; those lines are what collapsing is for.
 */
function anchorsOf(text: string) {
  const set = new Set<string>();
  for (const line of text.split("\n")) {
    const ref = line.match(FILE_LINE);
    if (ref) set.add(ref[0]);
    if (!SIGNAL.test(line) && !ALARM.test(line)) continue;
    const path = line.match(PATH_REF);
    if (path) set.add(path[1]);
    set.add(line.trim().slice(0, 80));
  }
  return set;
}
/** Collapse exact repeats and template repeats; signal lines never collapse. */
function collapse(lines: string[]) {
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(l, (counts.get(l) ?? 0) + 1);
  const out: string[] = [];
  const emitted = new Set<string>();
  const byTemplate = new Map<
    string,
    { first: number; last: number; n: number }
  >();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (SIGNAL.test(l) || ALARM.test(l) || !l.trim()) continue;
    const t = template(l);
    if (t === l) continue;
    const g = byTemplate.get(t);
    if (g) {
      g.last = i;
      g.n++;
    } else byTemplate.set(t, { first: i, last: i, n: 1 });
  }
  const templatedLast = new Map<number, { t: string; n: number }>();
  const templatedSkip = new Set<number>();
  for (const [t, g] of byTemplate) {
    if (g.n < 4) continue;
    templatedLast.set(g.first, { t, n: g.n });
    for (let i = g.first + 1; i < lines.length; i++)
      if (i !== g.last && template(lines[i]) === t && !SIGNAL.test(lines[i]))
        templatedSkip.add(i);
  }
  let blank = 0;
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) {
      if (++blank > 1) {
        changed = true;
        continue;
      }
      out.push("");
      continue;
    }
    blank = 0;
    if (templatedSkip.has(i)) {
      changed = true;
      continue;
    }
    const tl = templatedLast.get(i);
    if (tl) {
      out.push(`[×${tl.n} similar] ${l}`);
      changed = true;
      continue;
    }
    const n = counts.get(l) ?? 1;
    if (n >= 3 && !SIGNAL.test(l)) {
      if (emitted.has(l)) {
        changed = true;
        continue;
      }
      emitted.add(l);
      out.push(`[×${n}] ${l}`);
      changed = true;
      continue;
    }
    out.push(l);
  }
  return { lines: out, changed };
}
/** Keep the head, the tail and the most relevant lines until the budget fits. */
function truncate(lines: string[], terms: Set<string>, limit: number) {
  const head = Math.min(5, lines.length);
  const tail = Math.min(10, Math.max(0, lines.length - head));
  const keep = new Set<number>();
  for (let i = 0; i < head; i++) keep.add(i);
  for (let i = lines.length - tail; i < lines.length; i++) keep.add(i);
  const scored = lines
    .map((l, i) => ({ i, s: relevance(l, terms) }))
    .filter((x) => !keep.has(x.i) && x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i);
  let used = tokenEstimate(lines.filter((_, i) => keep.has(i)).join("\n"));
  for (const { i } of scored) {
    const cost = tokenEstimate(lines[i]) + 1;
    if (used + cost > limit * 0.85) break;
    keep.add(i);
    used += cost;
  }
  // Budget left after the signal lines goes to the rest in order, so a
  // listing whose every line scores zero still arrives as full as the
  // limit allows rather than as its head and tail alone.
  for (let i = 0; i < lines.length && used < limit * 0.85; i++) {
    if (keep.has(i)) continue;
    const cost = tokenEstimate(lines[i]) + 1;
    if (used + cost > limit * 0.85) break;
    keep.add(i);
    used += cost;
  }
  const out: string[] = [];
  const dropped: string[] = [];
  let gap = 0;
  const flush = () => {
    if (gap) out.push(`[… ${gap} lines omitted, lowest relevance]`);
    gap = 0;
  };
  for (let i = 0; i < lines.length; i++) {
    if (keep.has(i)) {
      flush();
      out.push(lines[i]);
    } else {
      gap++;
      dropped.push(lines[i]);
    }
  }
  flush();
  return { lines: out, dropped: dropped.join("\n") };
}
export function condense(text: string, opts: CondenseOptions): Condensed {
  const before = tokenEstimate(text);
  const untouched: Condensed = {
    text,
    before,
    after: before,
    applied: [],
    ids: [],
    anchors: null,
  };
  if (text.length < 120) return untouched;
  const applied: string[] = [];
  let dropped = "";
  let current = text;
  // Earlier outputs this turn: the same build run twice, the same test
  // re-run after a one-line fix. The orchestrator already has the first.
  const prior = (opts.prior ?? []).slice(-PRIOR_WINDOW);
  for (let k = prior.length - 1; k >= 0; k--) {
    const p = prior[k];
    if (p === text) {
      current = `[identical to the output of an earlier command this turn (${k + 1} of ${prior.length})]`;
      applied.push("duplicate");
      break;
    }
    if (p.length > 300 && text.length > 300) {
      const j = jaccard(trigrams(text), trigrams(p));
      if (j >= 0.85) {
        const was = new Set(p.split("\n"));
        const novel = text.split("\n").filter((l) => l.trim() && !was.has(l));
        current =
          `[near-identical to the output of an earlier command this turn (${k + 1} of ${prior.length}, ${Math.round(j * 100)}% the same); only the lines that differ follow]\n` +
          novel.slice(0, 60).join("\n") +
          (novel.length > 60
            ? `\n[… ${novel.length - 60} more differing lines]`
            : "");
        dropped = text;
        applied.push("near-duplicate");
        break;
      }
    }
  }
  if (!applied.length) {
    const lines = text.split("\n");
    const c = collapse(lines);
    let kept = c.lines;
    if (c.changed) applied.push("collapse");
    const terms = commandTerms(opts.command ?? "");
    if (tokenEstimate(kept.join("\n")) > opts.limit) {
      const t = truncate(kept, terms, opts.limit);
      kept = t.lines;
      dropped = t.dropped;
      applied.push("relevance");
    }
    current = kept.join("\n");
  }
  const ids = dropped ? identifiers(dropped, current) : [];
  if (ids.length) {
    current += `\nids_preserved: ${ids.join(", ")}`;
    applied.push("factsheet");
  }
  const after = tokenEstimate(current);
  // The net-win gate: a marker and a count cost tokens too.
  if (!applied.length || before - after < NET_WIN_TOKENS) return untouched;
  let anchors: number | null = null;
  if (after <= before * 0.1) {
    const was = anchorsOf(text);
    if (was.size) {
      let kept = 0;
      for (const a of was) if (current.includes(a)) kept++;
      anchors = kept / was.size;
    }
  }
  return { text: current, before, after, applied, ids, anchors };
}
