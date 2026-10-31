import { ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolDefinition } from "./providers";
import { Executor } from "./executor";

/**
 * Programmatic tool calling.
 *
 * A tool result normally lands in the context window whole, whether the
 * model needed all of it or one number from it. Here the model writes a
 * script instead: it calls tools as functions, keeps the intermediate results
 * in variables, loops, filters and joins them, and only what it prints or
 * returns comes back as the tool result. Twenty node reads that end in one
 * count cost the context one count.
 *
 * The script runs in a child Node process under the executor's sandbox
 * profile (no network, no files outside its workspace, no keys in its
 * environment). It cannot reach anything itself; every `tools.x()` call is a
 * request over a pipe that the engine answers with the same code path, checks
 * and privacy rules a direct tool call would get. The child is a container
 * for the model's code, not a new capability.
 */
export const SCRIPT: ToolDefinition = {
  name: "script",
  description:
    "Run JavaScript that calls your tools as async functions and return only what matters. Use it when a task needs several tool calls whose full results you do not need to read: read many memory nodes and count or filter them, search and open several pages and extract one fact from each, join results across calls. Intermediate results stay in the script's variables and never enter your context; only console output and the returned value come back. The code is the body of an async function with one argument, `tools`: `tools.tree_ls({path, depth})`, `tools.tree_read({path})`, `tools.tree_search({query})` and, when web access is on this turn, `tools.web_search({query})` and `tools.fetch_url({url, looking_for})`. Each returns the parsed tool result and throws on error. No network, filesystem or other modules. Keep the returned value small and specific.",
  input_schema: {
    type: "object",
    properties: {
      code: {
        type: "string",
        description:
          "JavaScript, the body of `async (tools) => { ... }`. Use `return` for the result and console.log for progress.",
      },
    },
    required: ["code"],
    additionalProperties: false,
  },
};

export const SCRIPT_LIMITS = {
  timeoutMs: 90_000,
  calls: 100,
  outputBytes: 256 * 1024,
  codeBytes: 50_000,
};

export type ToolFn = (input: unknown) => Promise<unknown> | unknown;

export interface ScriptResult {
  /** What the script printed, then its returned value as JSON. */
  output: string;
  calls: number;
  error?: string;
  timedOut?: boolean;
  truncated?: boolean;
  durationMs: number;
}

/**
 * The child side. Reads replies on stdin, writes requests on fd 3, runs the
 * model's code as an async function and prints its result. Kept as a plain
 * string so it ships without a build step and runs on any Node.
 */
export function runtime(names: string[], code: string) {
  return `"use strict";
const fs = require("node:fs");
const pending = new Map(); let seq = 0; let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk; let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    const p = pending.get(m.id); if (!p) continue; pending.delete(m.id);
    if (m.error !== undefined) p.reject(new Error(m.error)); else p.resolve(m.result);
  }
});
process.stdin.on("end", () => { for (const p of pending.values()) p.reject(new Error("The engine closed the connection.")); });
const call = (name) => (input) => new Promise((resolve, reject) => {
  const id = ++seq; pending.set(id, { resolve, reject });
  fs.writeSync(3, JSON.stringify({ id, name, input: input === undefined ? {} : input }) + "\\n");
});
const tools = Object.freeze(Object.fromEntries(${JSON.stringify(names)}.map((n) => [n, call(n)])));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
(async () => {
  const fn = new AsyncFunction("tools", ${JSON.stringify(code)});
  const result = await fn(tools);
  if (result !== undefined) process.stdout.write((seq ? "" : "") + "\\n=> " + (typeof result === "string" ? result : JSON.stringify(result, null, 1)));
  process.exit(0);
})().catch((e) => { process.stderr.write((e && e.name ? e.name + ": " : "Error: ") + ((e && e.message) || String(e))); process.exit(1); });
`;
}

export async function runScript(
  executor: Executor,
  code: string,
  tools: Record<string, ToolFn>,
  onCall?: (name: string) => void,
  limits = SCRIPT_LIMITS,
): Promise<ScriptResult> {
  const started = Date.now();
  if (code.length > limits.codeBytes)
    return {
      output: "",
      calls: 0,
      error: `Script longer than ${limits.codeBytes} characters.`,
      durationMs: 0,
    };
  if (!executor.available())
    return {
      output: "",
      calls: 0,
      error: "Sandboxed execution is only available on macOS in this build.",
      durationMs: 0,
    };
  if (!executor.node())
    return {
      output: "",
      calls: 0,
      error:
        "No Node runtime outside the home folder was found (the sandbox cannot read ~). Install one with Homebrew: brew install node.",
      durationMs: 0,
    };
  const workspace = executor.workspace();
  writeFileSync(
    join(workspace, "script.cjs"),
    runtime(Object.keys(tools), code),
  );
  const child = executor.spawnInteractive(workspace, "node script.cjs");
  if (!child)
    return {
      output: "",
      calls: 0,
      error: "Sandbox unavailable.",
      durationMs: 0,
    };
  try {
    return await drive(child, tools, onCall, limits, started);
  } finally {
    executor.discard(workspace);
  }
}

function drive(
  child: ChildProcess,
  tools: Record<string, ToolFn>,
  onCall: ((name: string) => void) | undefined,
  limits: typeof SCRIPT_LIMITS,
  started: number,
) {
  return new Promise<ScriptResult>((done) => {
    let stdout = "",
      stderr = "",
      calls = 0,
      truncated = false,
      timedOut = false,
      fatal: string | undefined,
      buf = "";
    const inflight = new Set<Promise<void>>();
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const collect = (into: "out" | "err") => (chunk: Buffer) => {
      const room = limits.outputBytes - stdout.length - stderr.length;
      if (room <= 0) {
        truncated = true;
        return;
      }
      const text = chunk.toString("utf8").slice(0, room);
      if (text.length < chunk.length) truncated = true;
      if (into === "out") stdout += text;
      else stderr += text;
    };
    child.stdout!.on("data", collect("out"));
    child.stderr!.on("data", collect("err"));
    const reply = (m: { id: number; result?: unknown; error?: string }) => {
      try {
        child.stdin!.write(JSON.stringify(m) + "\n");
      } catch {
        /* the child is gone; close handles the rest */
      }
    };
    const bridge = child.stdio[3] as NodeJS.ReadableStream;
    bridge.setEncoding("utf8");
    bridge.on("data", (chunk: string) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m: { id: number; name: string; input: unknown };
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (++calls > limits.calls) {
          fatal = `The script made more than ${limits.calls} tool calls and was stopped.`;
          reply({ id: m.id, error: fatal });
          kill();
          return;
        }
        const fn = tools[m.name];
        if (!fn) {
          reply({
            id: m.id,
            error: `No tool named ${m.name} is available in this script.`,
          });
          continue;
        }
        onCall?.(m.name);
        const p = (async () => {
          try {
            reply({ id: m.id, result: await fn(m.input) });
          } catch (e) {
            reply({
              id: m.id,
              error: e instanceof Error ? e.message : String(e),
            });
          }
        })();
        inflight.add(p);
        void p.finally(() => inflight.delete(p));
      }
    });
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, limits.timeoutMs);
    const finish = (exitCode: number | null) => {
      clearTimeout(timer);
      const error =
        fatal ??
        (timedOut
          ? `The script ran longer than ${Math.round(limits.timeoutMs / 1000)} seconds and was stopped.`
          : exitCode === 0
            ? undefined
            : stderr.trim() || `The script exited with code ${exitCode}.`);
      done({
        output: (error
          ? stdout
          : stdout + (stderr ? "\n[stderr] " + stderr : "")
        ).trim(),
        calls,
        error,
        timedOut: timedOut || undefined,
        truncated: truncated || undefined,
        durationMs: Date.now() - started,
      });
    };
    child.on("error", (e) => {
      stderr += String(e);
      finish(null);
    });
    child.on("close", (code) => finish(code));
  });
}
