/**
 * Context work that needs no model: what to carry forward, what must not be
 * paraphrased, and how hard a turn pressed on its window.
 *
 * Everything here is deterministic and runs in milliseconds, which is the
 * point. A model asked to restate a request drifts from it; a model asked to
 * summarise a conversation drops the file names and error lines the next turn
 * needs. Code copying those out does neither, costs nothing, and gives the
 * same bytes every time it is asked -- so what it produces can sit in a
 * cached prefix.
 *
 * The shapes follow provenance (github.com/prominence-chan/provenance and
 * provenance-core, Apache-2.0 / MIT): the "must match exactly" list its
 * orchestrators copy into every brief, the extractive brief its compaction
 * measured against a model-written one (the rules kept every changed file
 * and every failure; the model's version was faithful but shorter and came
 * back empty one time in six), and the per-turn strain score its app uses to
 * say a thread has outgrown its window.
 */

/** Literals worth copying: at most this many, at most this long in all. */
const MATCH_LIMIT = 30;
const MATCH_CHARS = 1500;
/**
 * The literals in a request that a paraphrase would get wrong: paths and file
 * names, quoted strings, flags, URLs, identifiers in backticks, and numbers
 * with their units. Copied by code from the user's own words, in order of
 * first appearance, so a brief written by a model can be held to them.
 */
export function mustMatch(text: string): string[] {
  const found: { at: number; value: string }[] = [];
  const add = (re: RegExp, group = 0) => {
    for (const m of text.matchAll(re)) {
      const value = (m[group] ?? "").trim();
      if (value.length >= 2 && value.length <= 200)
        found.push({ at: m.index ?? 0, value });
    }
  };
  // Backticked code and quoted strings: the user marked these as literal.
  add(/`([^`\n]{1,200})`/g, 1);
  add(/"([^"\n]{2,160})"/g, 1);
  add(/“([^”\n]{2,160})”/g, 1);
  add(/https?:\/\/[^\s<>()[\]"'`]+/g);
  // Paths: absolute, home-relative, dotted-relative, or with a directory part.
  add(/(?:~|\.{1,2})?\/[\w.@+-]+(?:\/[\w.@+-]+)*\/?/g);
  add(/\b[\w.@+-]+(?:\/[\w.@+-]+)+\b/g);
  // Bare file names with an extension.
  add(/\b[\w@+-]+\.(?:[a-z]{1,5}|[A-Z]{1,5})\b(?!\()/g);
  // Command-line flags.
  add(/(?<![\w-])--?[A-Za-z][\w-]*(?:=[^\s,;]+)?/g);
  // Numbers with a unit, percentages, versions, times and dates.
  add(
    /\b\d+(?:[.,]\d+)*\s?(?:%|ms|s|sec|min|h|hrs?|days?|weeks?|kb|mb|gb|tb|px|pt|em|rem|k|m|x|rows?|lines?|chars?|characters|words|tokens|items|files|pages|usd|eur|gbp)\b/gi,
  );
  add(/[$€£]\s?\d+(?:[.,]\d+)*/g);
  add(/\bv?\d+\.\d+(?:\.\d+)+\b/g);
  add(/\b\d{4}-\d{2}-\d{2}\b/g);
  add(/\b\d{1,2}:\d{2}(?:\s?[ap]m)?\b/gi);
  found.sort((a, b) => a.at - b.at || b.value.length - a.value.length);
  const out: string[] = [];
  let used = 0;
  for (const { value } of found) {
    // A literal already covered by a longer one adds nothing ("src" inside
    // "src/main/engine.ts"), and a bare sentence-ending word is not a file.
    if (out.some((kept) => kept.includes(value))) continue;
    if (/^[A-Za-z]+\.(?:e\.g|i\.e|etc)$/i.test(value)) continue;
    if (used + value.length > MATCH_CHARS) break;
    out.push(value);
    used += value.length;
    if (out.length >= MATCH_LIMIT) break;
  }
  return out;
}

/**
 * One thing a turn did through a tool, kept with the reply. The transcript
 * holds text only, so without this a conversation's record of what was
 * changed, run and read would be whatever the model happened to say about it.
 */
export interface TurnAction {
  tool: string;
  /** What it acted on: a tree path, a command, an address, a task label. */
  target: string;
  ok: boolean;
  /** Exit code and last line for a command; the error for a failure. */
  note?: string;
}
export interface DigestMessage {
  role: "user" | "assistant";
  content: string;
  auto?: boolean;
  meta?: { actions?: TurnAction[] };
}
const STOP = new Set(
  "the a an and or but if then else of to in on at by for from with without into onto over under about as is are was were be been being am do does did done have has had having i you he she it we they me my your our their this that these those there here what which who whom whose when where why how not no yes can could should would will shall may might must just also very really so than too it's i'm don't please thanks thank hi hello hey ok okay get got make made want need like know think see use using used let lets give tell show help some any all each every more most other another one two new now again still".split(
    " ",
  ),
);
/**
 * The words of a request that say what it is about. Retrieval used to match a
 * memory node on any single word of the question, "the" included, so the
 * envelope was always full and mostly of things that merely shared a common
 * word with it.
 */
export function contentWords(query: string): string[] {
  const seen = new Set<string>();
  for (const w of query
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu) ?? []) {
    if (STOP.has(w) || /^\d+$/.test(w)) continue;
    seen.add(w);
    if (seen.size >= 24) break;
  }
  return [...seen];
}
/** How many of the request's content words a piece of text carries. */
export function matchCount(words: string[], text: string) {
  const hay = text.toLowerCase();
  return words.filter((w) => hay.includes(w)).length;
}
/** Rules recalled into one turn at most. */
export const RULE_RECALL = 3;
/**
 * Which standing rules this conversation is about.
 *
 * Every approved rule used to be loaded whole into every chat, so three
 * rules written from study sessions ("end with concept-check questions and a
 * proof exercise") were applied to a question about trading. A rule now
 * arrives only when the conversation shares its subject, by the test
 * prominence-chan's recall uses for older conversations
 * (github.com/prominence-chan/prominence-chan, `recall_chat`): the text and
 * the rule must share at least two content words, and one of them has to be
 * rare across everything in memory, because sharing "code" or "write" with a
 * rule says nothing about whether the rule is for this request. No model is
 * asked, so the same conversation always recalls the same rules.
 *
 * `corpus` is the text of everything in memory, used only to count how many
 * items a word appears in.
 */
export function recallRules<T extends { title: string; content: string }>(
  about: string,
  rules: T[],
  corpus: string[],
  limit = RULE_RECALL,
): T[] {
  const words = contentWords(about);
  if (words.length < 2 || !rules.length) return [];
  const hay = corpus.map((c) => c.toLowerCase());
  // Rare: in at most three items in a hundred, and never fewer than two, so
  // a small memory still has rare words.
  const rare = Math.max(2, Math.ceil(hay.length * 0.03));
  const frequency = new Map(
    words.map((w) => [w, hay.filter((c) => c.includes(w)).length]),
  );
  return rules
    .map((rule, order) => {
      const text = (rule.title + " " + rule.content).toLowerCase();
      const shared = words.filter((w) => text.includes(w));
      return {
        rule,
        order,
        shared: shared.length,
        rare: shared.filter((w) => (frequency.get(w) ?? 0) <= rare).length,
      };
    })
    .filter((x) => x.shared >= 2 && x.rare >= 1)
    .sort((a, b) => b.rare - a.rare || b.shared - a.shared || a.order - b.order)
    .slice(0, limit)
    .map((x) => x.rule);
}
/** What a tool call acted on, for the action ledger. Bounded and literal. */
export function actionTarget(tool: string, input: unknown): string {
  const a = (input ?? {}) as Record<string, unknown>;
  const pick =
    a.path ??
    a.command ??
    a.url ??
    a.query ??
    a.label ??
    a.task ??
    a.question ??
    a.title ??
    "";
  return String(pick).replace(/\s+/g, " ").slice(0, 200);
}
const FAILURE =
  /\b(?:error|failed|failure|fails|could not|couldn't|cannot|can't|unable to|refused|denied|timed out|exit (?:code )?[1-9]\d*|not verified|did not (?:work|pass)|does not (?:work|pass)|broke|broken)\b/i;
const DECISION =
  /\b(?:decided|decision|chose|choose|going with|will use|we'll use|settled on|instead of|rather than|recommend(?:ed|ation)?|agreed|conclusion|concluded)\b/i;
const OPEN =
  /\b(?:todo|to do|next step|next:|still (?:need|open|missing|to)|remaining|open question|not yet|unverified|unresolved|pending|follow[- ]?up|later)\b/i;
const DONE =
  /\b(?:done|created|wrote|written|added|updated|changed|fixed|removed|deleted|renamed|moved|saved|installed|ran|built|passed|verified|implemented|configured|scheduled|sent)\b/i;
const clip = (s: string, n: number) =>
  s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
/** Lines of prose, with code fences kept out of the sentence rules. */
function prose(text: string) {
  const lines: string[] = [];
  let fenced = false;
  for (const raw of text.split("\n")) {
    if (/^\s*```/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
    if (line.length >= 12) lines.push(line);
  }
  return lines;
}
/** First line of each fenced shell block, and `$ `-prefixed lines. */
function commands(text: string) {
  const out: string[] = [];
  const fence = /```(?:bash|sh|shell|zsh|console)?\n([\s\S]*?)```/g;
  for (const m of text.matchAll(fence))
    for (const line of m[1].split("\n")) {
      const cmd = line.replace(/^\s*\$\s?/, "").trim();
      if (cmd && !cmd.startsWith("#") && /^[\w./~-]+(\s|$)/.test(cmd))
        out.push(cmd);
    }
  for (const m of text.matchAll(/^\s*\$ (.+)$/gm)) out.push(m[1].trim());
  return out;
}
/**
 * A brief of the assistant's side of a conversation, by rules alone.
 *
 * The user's requests are not in it: the engine already copies those
 * verbatim, and they are the one part that must never pass through anything
 * that could reword them. This is the supplementary record around them --
 * what was touched, what was run, what went wrong, what was decided and what
 * is still open -- each line lifted from the transcript as written, newest
 * kept first when a section is over its share.
 *
 * Sections share `budget` by weight; one that needs less leaves the rest to
 * the others. The same messages always give the same text.
 */
export function digest(messages: DigestMessage[], budget = 12000) {
  const replies = messages
    .map((m, i) => ({ ...m, turn: i + 1 }))
    .filter((m) => m.role === "assistant");
  const paths = new Map<string, { n: number; last: number }>();
  const urls = new Map<string, number>();
  const ran = new Map<string, number>();
  const failed: string[] = [],
    decided: string[] = [],
    open: string[] = [],
    done: string[] = [];
  for (const m of replies) {
    for (const lit of mustMatch(m.content)) {
      if (/^https?:\/\//.test(lit)) urls.set(lit, m.turn);
      else if (/[/.]/.test(lit) && !/\s/.test(lit) && /[A-Za-z]/.test(lit)) {
        const p = paths.get(lit) ?? { n: 0, last: 0 };
        paths.set(lit, { n: p.n + 1, last: m.turn });
      }
    }
    for (const c of commands(m.content)) ran.set(clip(c, 160), m.turn);
    for (const line of prose(m.content)) {
      const tagged = `[turn ${m.turn}] ${clip(line, 240)}`;
      if (FAILURE.test(line)) failed.push(tagged);
      else if (DECISION.test(line)) decided.push(tagged);
      else if (OPEN.test(line)) open.push(tagged);
      else if (DONE.test(line)) done.push(tagged);
    }
  }
  // What the turns did through tools, from the ledger kept with each reply.
  // These are facts rather than the model's account of them, so they go first.
  const CHANGES = /^(tree_write|tree_move|tree_archive|tree_update|script)$/;
  const changed = new Map<
    string,
    { n: number; last: number; failed: number; how: string }
  >();
  const ranCmd = new Map<
    string,
    { n: number; last: number; note: string; ok: boolean }
  >();
  const read = new Map<string, number>();
  const broke: string[] = [];
  const acts = replies.flatMap((m) =>
    (m.meta?.actions ?? []).map((a) => ({ ...a, turn: m.turn })),
  );
  acts.forEach((a, i) => {
    if (!a.target) return;
    if (a.tool === "run") {
      const p = ranCmd.get(a.target) ?? { n: 0, last: 0, note: "", ok: true };
      ranCmd.set(a.target, {
        n: p.n + 1,
        last: a.turn,
        note: a.note ?? "",
        ok: a.ok,
      });
    } else if (CHANGES.test(a.tool)) {
      const p = changed.get(a.target) ?? { n: 0, last: 0, failed: 0, how: "" };
      changed.set(a.target, {
        n: p.n + (a.ok ? 1 : 0),
        last: a.turn,
        failed: p.failed + (a.ok ? 0 : 1),
        how: a.tool.replace("tree_", ""),
      });
    } else if (a.ok) read.set(a.target, a.turn);
    if (!a.ok) {
      const later = acts
        .slice(i + 1)
        .some((b) => b.tool === a.tool && b.target === a.target && b.ok);
      broke.push(
        `[turn ${a.turn}] ${a.tool} ${clip(a.target, 120)}: ${clip(a.note ?? "failed", 160)}${later ? " (a later try worked)" : ""}`,
      );
    }
  });
  const last = replies.at(-1);
  const sections: { title: string; weight: number; lines: string[] }[] = [
    {
      title: "CHANGED (from the tool record)",
      weight: 3,
      lines: [...changed.entries()]
        .sort((a, b) => b[1].last - a[1].last)
        .map(
          ([p, v]) =>
            `${p}: ${v.how} ${v.n}x, last turn ${v.last}${v.failed ? `, ${v.failed} failed` : ""}`,
        ),
    },
    {
      title: "TRIED AND FAILED (from the tool record)",
      weight: 3,
      lines: broke.reverse(),
    },
    {
      title: "COMMANDS AND OUTCOMES (latest run of each)",
      weight: 2,
      lines: [...ranCmd.entries()]
        .sort((a, b) => b[1].last - a[1].last)
        .map(
          ([cmd, v]) =>
            `[turn ${v.last}] ${clip(cmd, 140)} -> ${v.note || (v.ok ? "ok" : "failed")}${v.n > 1 ? ` (run ${v.n}x)` : ""}`,
        ),
    },
    {
      title: "READ (names only)",
      weight: 1,
      lines: [...read.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([t]) => clip(t, 140)),
    },
    {
      title: "FILES AND PATHS NAMED",
      weight: 2,
      lines: [...paths.entries()]
        .sort((a, b) => b[1].last - a[1].last || b[1].n - a[1].n)
        .map(([p, v]) => `${p} (${v.n}x, last turn ${v.last})`),
    },
    {
      title: "WHAT WENT WRONG",
      weight: 3,
      lines: failed.reverse(),
    },
    { title: "DECISIONS", weight: 3, lines: decided.reverse() },
    {
      title: "COMMANDS SHOWN",
      weight: 2,
      lines: [...ran.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([c, t]) => `[turn ${t}] ${c}`),
    },
    { title: "REPORTED AS DONE", weight: 3, lines: done.reverse() },
    { title: "STILL OPEN", weight: 2, lines: open.reverse() },
    {
      title: "PAGES CITED",
      weight: 1,
      lines: [...urls.entries()].sort((a, b) => b[1] - a[1]).map(([u]) => u),
    },
    {
      title: "WHERE IT STOOD",
      weight: 2,
      lines: last ? [clip(last.content.trim().slice(-900), 900)] : [],
    },
  ].filter((s) => s.lines.length);
  if (!sections.length) return "";
  // Two passes: each section takes what it needs up to its share, then what
  // the small ones left over is handed to the ones still wanting.
  const total = sections.reduce((n, s) => n + s.weight, 0);
  const need = sections.map((s) =>
    s.lines.reduce((n, l) => n + l.length + 3, s.title.length + 2),
  );
  const share = sections.map((s) => Math.floor((budget * s.weight) / total));
  const grant = need.map((n, i) => Math.min(n, share[i]));
  let spare = budget - grant.reduce((a, b) => a + b, 0);
  for (let i = 0; i < sections.length && spare > 0; i++) {
    const extra = Math.min(spare, need[i] - grant[i]);
    grant[i] += extra;
    spare -= extra;
  }
  return sections
    .map((s, i) => {
      const kept: string[] = [];
      let used = s.title.length + 2;
      for (const line of s.lines) {
        if (used + line.length + 3 > grant[i]) break;
        kept.push("- " + line);
        used += line.length + 3;
      }
      const dropped = s.lines.length - kept.length;
      return kept.length
        ? `${s.title}\n${kept.join("\n")}${dropped ? `\n- (${dropped} older not shown)` : ""}`
        : "";
    })
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Whether a reviewer-proposed command only looks.
 *
 * A reviewer names a command that would settle a doubt, and the harness runs
 * it so the answer is an exit code rather than a second opinion. That is only
 * safe for commands that read: the reviewer is another model, possibly on
 * another vendor, and its text is not the user's instruction. So this is an
 * allow-shape, not a blocklist with holes -- anything that writes, installs,
 * deletes, changes history, reaches the network or chains through a shell is
 * refused, and the claim is reported as not verified instead.
 */
export function readOnlyCheck(command: string): string | null {
  const c = command.trim();
  if (!c) return "empty command";
  if (c.length > 600) return "too long to be a single check";
  if (/[\n\r]/.test(c)) return "more than one line";
  if (/`|\$\(|<\(/.test(c)) return "command substitution";
  // Redirection to anything but the null device writes a file.
  if (/>{1,2}(?!>)(?!\s*(?:\/dev\/null\b|&))/.test(c.replace(/2>&1/g, "")))
    return "redirects output to a file";
  if (/\|\s*(?:sudo\s+)?(?:ba|z|da|k|fi)?sh\b/.test(c))
    return "pipes into a shell";
  const verbs =
    /(?:^|[;&|]\s*|\bxargs\s+|\bexec\s+)(?:sudo|rm|rmdir|mv|cp|dd|mkfs|chmod|chown|chgrp|ln|truncate|shred|kill|killall|pkill|shutdown|reboot|launchctl|defaults|osascript|open|curl|wget|ssh|scp|rsync|nc|ncat|telnet|ftp|brew|pip3?|pipx|uv|conda|npm|pnpm|yarn|bun|npx|cargo|gem|go|make|docker|kubectl|tee|touch|mkdir|sed\s+-i|perl\s+-[a-z]*i|eval|source|export|unset|alias|crontab)\b/;
  const hit = verbs.exec(c);
  if (hit) {
    const verb = hit[0].replace(/^[;&|\s]+|xargs\s+|exec\s+/g, "").trim();
    // Running the project's own tests is the commonest useful check, and the
    // one a reviewer most often asks for; nothing else from those tools is.
    const tests =
      /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|lint|check)\b/.test(
        c,
      ) ||
      /^(?:cargo|go)\s+test\b/.test(c) ||
      /^make\s+(?:test|check)\b/.test(c) ||
      /^uv\s+run\s+pytest\b/.test(c);
    if (!tests || /[;&|]/.test(c)) return `"${verb}" can change things`;
  }
  if (
    /\bgit\s+(?!status|diff|log|show|ls-files|rev-parse|branch\s*(?:-a|--list|--show-current)?\s*$|blame|grep|describe|cat-file)/.test(
      c,
    )
  )
    return "a git command that is not read-only";
  if (/\bfind\b.*\s-(?:delete|exec|execdir|ok)\b/.test(c))
    return "find with an action";
  return null;
}

/**
 * How hard one turn pressed on its context, from facts the loop already has.
 *
 * Nothing here is a judgement about the answer. Each item is something that
 * only happens when a conversation is larger than its window is comfortable
 * with, and the weights say how much: a reply cut off at the output limit or
 * a compaction that failed is the window being out of room; old results
 * being cleared is routine once and a sign when it is most of the turn.
 */
export function strain(facts: {
  /** Largest prompt sent this turn, in tokens. */
  peakInput: number;
  /** Characters of tool results cleared to pointers this turn. */
  cleared: number;
  /** Tool rounds used, and the ceiling. */
  rounds: number;
  roundLimit: number;
  /** The loop told the model it was repeating itself. */
  repeats: number;
  /** The output budget had to be raised after an empty reply. */
  raised: boolean;
  /** The final reply hit the output limit. */
  truncated: boolean;
  /** Automatic compaction was needed after this turn, and whether it failed. */
  compacted: boolean;
  compactionFailed: boolean;
}) {
  const reasons: string[] = [];
  let score = 0;
  const add = (n: number, why: string) => {
    score += n;
    reasons.push(why);
  };
  if (facts.compactionFailed)
    add(3, "the summary of earlier turns could not be written");
  if (facts.truncated) add(2, "the reply was cut off at the output limit");
  if (facts.peakInput >= 150000)
    add(2, `one request carried ${Math.round(facts.peakInput / 1000)}k tokens`);
  else if (facts.peakInput >= 90000)
    add(1, `one request carried ${Math.round(facts.peakInput / 1000)}k tokens`);
  if (facts.repeats) add(2, "the same step was repeated with the same result");
  if (
    facts.roundLimit >= 4 &&
    facts.rounds >= Math.floor(facts.roundLimit * 0.8)
  )
    add(1, `${facts.rounds} of ${facts.roundLimit} tool rounds were used`);
  if (facts.cleared >= 60000)
    add(
      1,
      `${Math.round(facts.cleared / 1000)}k characters of earlier results were dropped to make room`,
    );
  if (facts.raised) add(1, "reasoning used the whole output budget once");
  // Compaction on its own is routine for any long conversation: noted, not scored.
  if (facts.compacted && !facts.compactionFailed)
    reasons.push("earlier turns were folded into a summary");
  return { score, reasons };
}
export { strained } from "../shared/types";
