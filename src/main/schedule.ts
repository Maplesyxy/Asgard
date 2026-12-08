import { createHash } from "node:crypto";

/**
 * Scheduled work that needs no model: when a schedule is next due, and
 * whether a check that ran before the model says there is anything to do.
 * Pure functions of what they are given, so they are tested without a clock,
 * a store or a process. The engine owns the rows and the running.
 */

export const SCHEDULE_LIMITS = {
  /** Active schedules in one conversation, and across all of them. */
  perSession: 8,
  total: 24,
  /** A repeating schedule is at least this far apart. */
  minEveryMinutes: 5,
  maxEveryMinutes: 60 * 24 * 30,
  /** How long the check command may take, and how much of it a turn is shown. */
  checkTimeoutMs: 60_000,
  checkOutputChars: 6000,
  /** A process's output handed to the turn it wakes. */
  processTailChars: 4000,
};
/** The exit code by which a check says "nothing to do". */
export const SKIP_EXIT = 10;

export type ScheduleKind = "at" | "every" | "cron" | "process";

const FIELDS: [name: string, min: number, max: number][] = [
  ["minute", 0, 59],
  ["hour", 0, 23],
  ["day of month", 1, 31],
  ["month", 1, 12],
  ["day of week", 0, 6],
];
export interface Cron {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  /** Whether the day fields were given as something other than `*`. */
  domAny: boolean;
  dowAny: boolean;
}
/**
 * Five fields, local time: minute, hour, day of month, month, day of week
 * (0 or 7 is Sunday). Numbers, `*`, lists, ranges and steps; no names and no
 * macros, so what is stored is what is read back.
 */
export function parseCron(expr: string): Cron {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5)
    throw new Error(
      'A cron line has five fields: minute hour day-of-month month day-of-week, e.g. "30 9 * * 1-5".',
    );
  const sets = parts.map((part, i) => {
    const [name, min, top] = FIELDS[i];
    const max = i === 4 ? 7 : top;
    const out = new Set<number>();
    for (const piece of part.split(",")) {
      const m = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(piece);
      if (!m) throw new Error(`The ${name} field "${part}" cannot be read.`);
      const step = m[3] === undefined ? 1 : Number(m[3]);
      const from = m[1] === "*" ? min : Number(m[1]);
      const to =
        m[1] === "*"
          ? max === 7
            ? 6
            : max
          : m[2] !== undefined
            ? Number(m[2])
            : m[3] !== undefined
              ? max === 7
                ? 6
                : max
              : from;
      if (m[1] === "*" && m[2] !== undefined)
        throw new Error(`The ${name} field "${part}" cannot be read.`);
      if (step < 1 || from < min || to > max || from > to)
        throw new Error(
          `The ${name} field "${part}" is outside ${min}-${top}.`,
        );
      for (let v = from; v <= to; v += step) out.add(i === 4 ? v % 7 : v);
    }
    return out;
  });
  return {
    minute: sets[0],
    hour: sets[1],
    dom: sets[2],
    month: sets[3],
    dow: sets[4],
    domAny: parts[2] === "*",
    dowAny: parts[4] === "*",
  };
}
/**
 * The first minute after `after` that the line matches, or null when there is
 * none within four years (the 30th of February). When both day fields are
 * restricted either one matching is enough, which is how cron reads it.
 */
export function nextCron(expr: string, after: Date): Date | null {
  const c = parseCron(expr);
  const d = new Date(after.getTime());
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const end = after.getTime() + 4 * 366 * 86400_000;
  const dayOk = () => {
    const dom = c.dom.has(d.getDate()),
      dow = c.dow.has(d.getDay());
    if (c.domAny && c.dowAny) return true;
    if (c.domAny) return dow;
    if (c.dowAny) return dom;
    return dom || dow;
  };
  while (d.getTime() <= end) {
    if (!c.month.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
    } else if (!dayOk()) {
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
    } else if (!c.hour.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0);
    } else if (!c.minute.has(d.getMinutes())) {
      d.setMinutes(d.getMinutes() + 1, 0, 0);
    } else return d;
  }
  return null;
}
/**
 * A moment the user or a model wrote: "2026-12-09 18:30" in local time, or a
 * full ISO timestamp. Null when it is neither.
 */
export function parseAt(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim());
  if (m) {
    const [y, mo, day, h, mi] = m.slice(1).map(Number);
    const d = new Date(y, mo - 1, day, h, mi, 0, 0);
    // A date that does not exist rolls over instead of failing; refuse it.
    return d.getMonth() === mo - 1 && d.getDate() === day && h < 24 && mi < 60
      ? d
      : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(text.trim()))
    return null;
  const d = new Date(text.trim());
  return Number.isNaN(d.getTime()) ? null : d;
}
/**
 * When a schedule comes due after a run or a skip at `now`. Null means it
 * does not come due by the clock again: a one-off that has fired, a cron line
 * with no future match, or one that waits on a process.
 *
 * A repeating schedule counts from now, not from when it was last due, so an
 * app that was closed for a day runs it once on opening and not once for
 * every interval it missed.
 */
export function nextDue(
  kind: ScheduleKind,
  spec: string,
  now: Date,
): string | null {
  if (kind === "every")
    return new Date(now.getTime() + Number(spec) * 60_000).toISOString();
  if (kind === "cron") return nextCron(spec, now)?.toISOString() ?? null;
  return null;
}
/** One line saying when, for the prompt that asks and for the list. */
export function describeWhen(kind: ScheduleKind, spec: string) {
  if (kind === "at") return `once, at ${new Date(spec).toLocaleString()}`;
  if (kind === "every") {
    const n = Number(spec);
    return n % 60 === 0
      ? `every ${n / 60} hour${n === 60 ? "" : "s"}`
      : `every ${n} minutes`;
  }
  if (kind === "cron") return `on the cron line "${spec}" (local time)`;
  return `once, when background process ${spec} exits`;
}
export const hashOutput = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export interface CheckFacts {
  /** The check's exit code; null when it timed out or could not start. */
  exitCode: number | null;
  /** Hash of what it printed this time, and at the last run that woke a model. */
  hash: string;
  lastHash: string;
  /** Skip when the output is the same as at the last real run. */
  skipUnchanged: boolean;
  /** Skips in a row so far, and the most that are allowed (0: no limit). */
  skips: number;
  maxSkips: number;
  /** A real run anyway once this many hours have passed (0: never forced). */
  forceHours: number;
  lastRunAt: string | null;
  now: Date;
}
/**
 * Whether the check leaves anything for a model to do. It skips on
 * `SKIP_EXIT`, and on unchanged output when that was asked for. Anything else
 * runs the model: a check that crashed or timed out fails open, because a
 * broken check that silences its schedule for good is worse than one extra
 * turn. Two limits end a run of skips, so "nothing changed" cannot hide a
 * check that has quietly stopped measuring anything.
 */
export function checkVerdict(f: CheckFacts): { run: boolean; why: string } {
  const quiet =
    f.exitCode === SKIP_EXIT
      ? `the check exited ${SKIP_EXIT}`
      : f.skipUnchanged &&
          f.exitCode === 0 &&
          f.lastHash !== "" &&
          f.hash === f.lastHash
        ? "the check printed what it printed at the last run"
        : "";
  if (!quiet)
    return {
      run: true,
      why:
        f.exitCode === null
          ? "the check did not finish, so the run goes ahead"
          : f.exitCode === 0
            ? "the check found something to do"
            : `the check exited ${f.exitCode}, so the run goes ahead`,
    };
  if (f.maxSkips > 0 && f.skips >= f.maxSkips)
    return { run: true, why: `${f.skips} skips in a row, which is the limit` };
  if (f.forceHours > 0) {
    const since = f.lastRunAt
      ? f.now.getTime() - new Date(f.lastRunAt).getTime()
      : Infinity;
    if (since >= f.forceHours * 3600_000)
      return {
        run: true,
        why: `no real run for ${f.forceHours} hours, which is the limit`,
      };
  }
  return { run: false, why: quiet };
}
