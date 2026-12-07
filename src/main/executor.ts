import { ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
/**
 * Sandboxed command execution.
 *
 * This is the only place in Asgard that runs anything outside the process, and
 * it exists for one reason: a verifier that is another language model has no
 * ground truth to check against. A compiler error, a failing test and a
 * non-zero exit code are signals no model wrote.
 *
 * Isolation on macOS is a `sandbox-exec` profile. A deny-by-default profile
 * aborts on modern macOS -- dyld's shared cache and the bootstrap server need
 * more than a bare profile grants -- so this denies the specific things that
 * matter and is verified by tests that actually try to break out: reading the
 * home directory, writing to it, and reaching the network. That is a weaker
 * guarantee than a container and it is stated plainly rather than implied:
 * unknown capabilities remain allowed. Docker, when its daemon is running and
 * an image is configured, is the stronger backend.
 */
export const LIMITS = {
  timeoutMs: 60000,
  maxTimeoutMs: 600000,
  outputBytes: 1024 * 1024,
  maxFiles: 40,
  maxFileBytes: 2 * 1024 * 1024,
};
/** What bounds a process started with `Executor.start`. */
export const BACKGROUND = {
  max: 4,
  lifetimeMs: 4 * 3600_000,
  outputBytes: 64 * 1024,
};
export interface BackgroundProcess {
  id: string;
  /** The chat that started it. */
  owner: string;
  pid: number;
  command: string;
  startedAt: string;
  running: boolean;
  exitCode: number | null;
}
export interface RunSpec {
  command: string;
  signal?: AbortSignal;
  /** Files written into the workspace before the command runs. */
  files?: Record<string, string>;
  timeoutMs?: number;
  /**
   * `isolated` (the default) runs in a throwaway workspace that cannot see the
   * home directory. `home` runs in `cwd` inside home; `full` runs in any
   * selected directory. Both deny SECRETS and writes to NO_PERSIST. Defaulting
   * to the stricter one
   * means a caller that forgets to pass a scope gets the safe one.
   */
  scope?: Scope;
  /** Allow the network. Honoured in home/full scopes; isolated stays offline. */
  network?: boolean;
  /** Colon-separated PATH override; blank or missing means the login shell's. */
  path?: string;
  /** Working directory for home/full scopes. Home must stay inside home. */
  cwd?: string;
}
export interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
  workspace: string;
  backend: "sandbox-exec" | "none";
}
/** Paths are interpolated into the profile, so quotes must not escape it. */
const literal = (path: string) => `"${path.replace(/(["\\])/g, "\\$1")}"`;
/**
 * Never readable, whatever the scope. These are the things that turn a mistake
 * into an account compromise: keys, tokens, browser state, and the message and
 * mail stores. Grounded in what actually exists on a macOS home directory
 * rather than guessed, and deliberately denied by read *and* write -- a
 * credential that cannot be read but can be overwritten is still a problem.
 */
export const SECRETS = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".npmrc",
  ".netrc",
  ".docker/config.json",
  ".config/gcloud",
  ".config/op",
  // Claude Code's own config holds credentials; its transcripts, which live
  // under .claude/projects, deliberately stay readable.
  ".claude.json",
  ".claude/.credentials.json",
  "Library/Keychains",
  "Library/Messages",
  "Library/Cookies",
  "Library/Mail",
  "Library/Safari",
  "Library/Application Support/Google/Chrome",
  "Library/Application Support/Firefox",
];
/**
 * Readable but never writable: the files that would let one command outlive
 * the sandbox. A shell rc or a LaunchAgent is how a single bad command becomes
 * a permanent one, and nothing legitimate needs to edit them from here.
 */
export const NO_PERSIST = [
  ".zshrc",
  ".zprofile",
  ".zshenv",
  ".bashrc",
  ".bash_profile",
  ".profile",
  "Library/LaunchAgents",
];
export type Scope = "isolated" | "home" | "full";
export const BASE_PATH =
  "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin";
/** `first` ahead of `base`, duplicates and empty entries dropped. */
export function mergePath(first: string, base: string) {
  const seen = new Set<string>();
  return (first + ":" + base)
    .split(":")
    .map((p) => p.trim())
    .filter((p) => p && !seen.has(p) && seen.add(p))
    .join(":");
}
/**
 * `isolated` is the original: a throwaway workspace, no reads of the home
 * directory at all. It is what `experiment` probes run under, because a
 * measurement should not depend on anything outside what it was given.
 *
 * `home` is for working on the user's home files. `full` can reach paths the
 * app and macOS allow. Both still deny the lists above. Network access stays
 * separately controlled by Settings.
 *
 * Rule order matters: sandbox profiles take the *last* matching rule, so the
 * denylists come after the home-wide allow. Verified by tests that run real
 * commands rather than by reading the profile.
 */
/**
 * The profile the PATH probe runs under. The probe has to read the user's
 * login files -- that is the whole point of it -- so this cannot stop their
 * code from running. It narrows what that code can reach: no network, no
 * writes anywhere, and none of the secret paths. Reads of the rest of the
 * home directory stay allowed, because a login file that cannot read its own
 * configuration is a login file that reports the wrong PATH.
 *
 * The three devices are allowed because login files redirect to /dev/null
 * constantly. Denying every write was measured against this machine's own
 * profile: nvm and Homebrew both failed partway through and the PATH came
 * back missing node, brew and conda -- the exact entries the probe exists to
 * find. A guarantee that silently breaks the feature it guards is worse than
 * the narrower one.
 */
export function probeProfile(home: string) {
  const under = (rel: string[]) =>
    rel.map((r) => `(subpath ${literal(home + "/" + r)})`).join(" ");
  return [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny file-write*)",
    '(allow file-write* (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr"))',
    `(deny file-read* ${under(SECRETS)})`,
  ].join("\n");
}
export function profile(
  workspace: string,
  home: string,
  scope: Scope = "isolated",
  network = false,
) {
  const under = (rel: string[]) =>
    rel.map((r) => `(subpath ${literal(home + "/" + r)})`).join(" ");
  if (scope === "isolated")
    return [
      "(version 1)",
      "(allow default)",
      "(deny network*)",
      "(deny file-write*)",
      `(allow file-write* (subpath ${literal(workspace)}) (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr"))`,
      `(deny file-read* (subpath ${literal(home)}))`,
      `(allow file-read* (subpath ${literal(workspace)}))`,
    ].join("\n");
  if (scope === "full")
    return [
      "(version 1)",
      "(allow default)",
      ...(network ? [] : ["(deny network*)"]),
      `(deny file-read* file-write* ${under(SECRETS)})`,
      `(deny file-write* ${under(NO_PERSIST)})`,
    ].join("\n");
  return [
    "(version 1)",
    "(allow default)",
    // The network is a setting in home scope -- a login, a package install
    // or a pull is most of what a terminal is for -- and never in isolated.
    ...(network ? [] : ["(deny network*)"]),
    "(deny file-write*)",
    `(allow file-write* (subpath ${literal(home)}) (subpath ${literal(workspace)}) (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr"))`,
    `(deny file-read* file-write* ${under(SECRETS)})`,
    `(deny file-write* ${under(NO_PERSIST)})`,
  ].join("\n");
}
export class Executor {
  constructor(
    private readonly limits = LIMITS,
    private readonly home = realpathSync(homedir()),
  ) {}
  available() {
    return process.platform === "darwin";
  }
  private loginPathCache?: string;
  /**
   * The PATH a terminal would have: the login shell's, read once, merged with
   * the system directories so a broken rc file cannot lose `ls`. Reading it
   * means running the user's login files, which is what picks up conda, nvm
   * and cargo -- and is also arbitrary code execution, so where it runs
   * matters.
   *
   * It used to run as `$SHELL -lic` directly, outside any profile. Two faults
   * in one line: `-i` makes it an *interactive* login shell, so `.zshrc` was
   * sourced as well as the login files, and running outside `sandbox-exec`
   * meant all of it executed with the home directory writable and the network
   * open -- before the isolated command it was preparing for had started. The
   * isolated-scope guarantee did not cover its own setup step.
   *
   * Now: `-l` without `-i`, and the probe runs under `probeProfile`, which
   * denies the network, denies every write and denies the secret paths. That
   * narrows what login files can do rather than claiming they are harmless.
   * Setting `commandPath` in Settings skips the probe altogether, which is
   * the way to avoid running them at all.
   */
  loginPath() {
    if (this.loginPathCache !== undefined) return this.loginPathCache;
    let found = "";
    if (this.available()) {
      const dir = mkdtempSync(join(realpathSync(tmpdir()), "asgard-path-"));
      const sb = join(dir, "probe.sb");
      try {
        writeFileSync(sb, probeProfile(this.home), "utf8");
        found = execFileSync(
          "/usr/bin/sandbox-exec",
          [
            "-f",
            sb,
            process.env.SHELL?.startsWith("/") ? process.env.SHELL : "/bin/zsh",
            "-lc",
            'printf %s "$PATH"',
          ],
          {
            encoding: "utf8",
            timeout: 5000,
            stdio: ["ignore", "pipe", "ignore"],
            env: { HOME: this.home, TERM: "dumb", PATH: BASE_PATH },
          },
        );
      } catch {
        found = "";
      } finally {
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch {
          /* the temp dir outlives us at worst */
        }
      }
    }
    this.loginPathCache = mergePath(found, BASE_PATH);
    return this.loginPathCache;
  }
  /**
   * Kill every command still running. `engine.cancel()` aborted the provider
   * request and left the sandbox children alone, so pressing stop during a
   * long command meant it kept going -- with the user's files writable --
   * until its own timeout. Kills the group, because a shell that spawned
   * children leaves orphans.
   */
  killAll() {
    for (const child of this.live) {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      }
    }
    this.live.clear();
  }
  private live = new Set<ChildProcess>();
  searchPath(override?: string) {
    return override?.trim() ? mergePath(override, BASE_PATH) : this.loginPath();
  }
  /** A disposable workspace outside the home directory the profile denies. */
  workspace() {
    return realpathSync(
      mkdtempSync(join(realpathSync(tmpdir()), "asgard-run-")),
    );
  }
  /**
   * Spawn one command under the profile for its scope. `run` and `start`
   * both come through here, so a background process is held to exactly the
   * rules a foreground one is: the same working-directory check, the same
   * profile, the same scrubbed environment.
   */
  private launch(spec: RunSpec, workspace: string) {
    const scope = spec.scope ?? "isolated";
    // Resolved here rather than trusted from the caller. Home scope is checked
    // against home; full scope relies on the explicit Settings grant.
    let cwd = workspace;
    if (scope !== "isolated") {
      if (!spec.cwd)
        throw new Error("A working directory is required for this scope.");
      cwd = realpathSync(spec.cwd);
      if (
        scope === "home" &&
        cwd !== this.home &&
        !cwd.startsWith(this.home + "/")
      )
        throw new Error(
          `The working directory must be inside ${this.home}; ${cwd} is not.`,
        );
    }
    for (const [name, content] of Object.entries(spec.files ?? {}).slice(
      0,
      this.limits.maxFiles,
    )) {
      // Written relative to the workspace, and never outside it.
      const target = resolve(workspace, name);
      if (!target.startsWith(workspace + "/"))
        throw new Error(`Refusing to write outside the workspace: ${name}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, String(content).slice(0, this.limits.maxFileBytes));
    }
    // The profile always lives in the throwaway workspace, never in the
    // user's working directory: running a command should not litter their
    // project with artefacts of the harness.
    const profilePath = join(workspace, ".asgard-profile.sb");
    writeFileSync(
      profilePath,
      profile(
        workspace,
        this.home,
        scope,
        scope !== "isolated" && !!spec.network,
      ),
    );
    return spawn(
      "/usr/bin/sandbox-exec",
      ["-f", profilePath, "/bin/sh", "-c", spec.command],
      {
        cwd,
        detached: true,
        // Scrubbed deliberately: the parent process holds provider API keys
        // in its environment and none of them belong in a sandbox. HOME is
        // the real one under home scope, because tools that cannot find
        // their own configuration behave nothing like they do in a terminal
        // -- but TMPDIR stays in the throwaway workspace either way.
        env: {
          PATH: this.searchPath(spec.path),
          HOME: scope === "isolated" ? workspace : this.home,
          TMPDIR: workspace,
          LANG: "en_US.UTF-8",
          TERM: "dumb",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  }
  async run(spec: RunSpec, workspace = this.workspace()): Promise<RunResult> {
    const started = Date.now();
    const base: Omit<RunResult, "exitCode" | "stdout" | "stderr"> = {
      timedOut: false,
      truncated: false,
      durationMs: 0,
      workspace,
      backend: "sandbox-exec",
    };
    if (!this.available())
      return {
        ...base,
        backend: "none",
        exitCode: null,
        stdout: "",
        stderr: "Sandboxed execution is only available on macOS in this build.",
      };
    const timeout = Math.min(
      this.limits.maxTimeoutMs,
      Math.max(1000, spec.timeoutMs ?? this.limits.timeoutMs),
    );
    return await new Promise<RunResult>((done) => {
      const child = this.launch(spec, workspace);
      this.live.add(child);
      let stdout = "",
        stderr = "",
        truncated = false,
        timedOut = false;
      const collect = (into: "out" | "err") => (chunk: Buffer) => {
        const room = this.limits.outputBytes - stdout.length - stderr.length;
        if (room <= 0) {
          truncated = true;
          return;
        }
        const text = chunk.toString("utf8").slice(0, room);
        if (text.length < chunk.length) truncated = true;
        if (into === "out") stdout += text;
        else stderr += text;
      };
      child.stdout.on("data", collect("out"));
      child.stderr.on("data", collect("err"));
      const kill = () => {
        // Kill the group: a shell that spawned children leaves orphans.
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, timeout);
      const onAbort = () => kill();
      if (spec.signal?.aborted) kill();
      else spec.signal?.addEventListener("abort", onAbort, { once: true });
      const finish = (exitCode: number | null) => {
        clearTimeout(timer);
        spec.signal?.removeEventListener("abort", onAbort);
        this.live.delete(child);
        done({
          ...base,
          exitCode,
          stdout,
          stderr,
          truncated,
          timedOut,
          durationMs: Date.now() - started,
        });
      };
      child.on("error", (e) => {
        stderr += String(e);
        finish(null);
      });
      child.on("close", finish);
    });
  }
  private background = new Map<
    string,
    {
      child: ChildProcess;
      info: BackgroundProcess;
      output: string;
      workspace: string;
      timer: NodeJS.Timeout;
    }
  >();
  /**
   * Start a command that is meant to keep running -- a local server -- and
   * come back once it has had `settleMs` to fail. `run` waits for exit and
   * kills at its timeout, so a server started there died with the command
   * that started it. A background process is not tied to a turn: it ends
   * when it is stopped, when the app quits, or at `BACKGROUND.lifetimeMs`.
   * The count is capped, and only the tail of its output is kept.
   */
  async start(
    spec: RunSpec & { owner: string },
    settleMs = 2500,
  ): Promise<BackgroundProcess & { output: string }> {
    if (!this.available())
      throw new Error(
        "Sandboxed execution is only available on macOS in this build.",
      );
    if ((spec.scope ?? "isolated") === "isolated")
      throw new Error(
        "A background process needs the home or full-disk scope: the isolated sandbox has no network to serve on and its folder is thrown away.",
      );
    const running = [...this.background.values()].filter((b) => b.info.running);
    if (running.length >= BACKGROUND.max)
      throw new Error(
        `${BACKGROUND.max} background processes are already running. Stop one first.`,
      );
    const workspace = this.workspace();
    const child = this.launch(spec, workspace);
    const id = "bg-" + randomUUID().slice(0, 8);
    const entry = {
      child,
      output: "",
      workspace,
      info: {
        id,
        owner: spec.owner,
        pid: child.pid ?? 0,
        command: spec.command.slice(0, 400),
        startedAt: new Date().toISOString(),
        running: true,
        exitCode: null as number | null,
      },
      timer: setTimeout(() => this.stop(id), BACKGROUND.lifetimeMs),
    };
    entry.timer.unref?.();
    this.background.set(id, entry);
    const collect = (chunk: Buffer) => {
      entry.output = (entry.output + chunk.toString("utf8")).slice(
        -BACKGROUND.outputBytes,
      );
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    const exited = new Promise<void>((done) => {
      const finish = (code: number | null) => {
        entry.info.running = false;
        entry.info.exitCode = code;
        clearTimeout(entry.timer);
        this.discard(workspace);
        done();
      };
      child.on("error", (e) => {
        entry.output += String(e);
        finish(null);
      });
      child.on("close", finish);
    });
    await Promise.race([exited, new Promise((r) => setTimeout(r, settleMs))]);
    return { ...entry.info, output: entry.output };
  }
  /** Background processes, newest last. `owner` narrows it to one chat's. */
  processes(owner?: string): BackgroundProcess[] {
    return [...this.background.values()]
      .filter((b) => !owner || b.info.owner === owner)
      .map((b) => ({ ...b.info }));
  }
  /** The kept tail of a background process's output, or null if unknown. */
  logs(id: string) {
    return this.background.get(id)?.output ?? null;
  }
  /** Kill a background process and its children. False if it is not known. */
  stop(id: string) {
    const b = this.background.get(id);
    if (!b) return false;
    if (b.info.running)
      try {
        process.kill(-b.child.pid!, "SIGKILL");
      } catch {
        try {
          b.child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      }
    return true;
  }
  /** Quitting the app ends every background process it started. */
  stopBackground() {
    for (const id of this.background.keys()) this.stop(id);
  }
  /** Where a Node runtime outside the home directory lives, if one does. */
  node(): string | null {
    for (const p of ["/opt/homebrew/bin/node", "/usr/local/bin/node"])
      if (existsSync(p)) return p;
    return null;
  }
  /**
   * Spawn one command under the same profile `run` uses, but keep the pipes:
   * stdin to write to, stdout and stderr to read, and an extra fd 3 the child
   * may write to. The caller owns the process and its timeout. Used by the
   * script tool, whose child talks back over fd 3 to ask for tool calls.
   */
  spawnInteractive(workspace: string, command: string) {
    if (!this.available()) return null;
    const profilePath = join(workspace, ".asgard-profile.sb");
    writeFileSync(profilePath, profile(workspace, this.home));
    return spawn(
      "/usr/bin/sandbox-exec",
      ["-f", profilePath, "/bin/sh", "-c", command],
      {
        cwd: workspace,
        detached: true,
        env: {
          PATH: BASE_PATH,
          HOME: workspace,
          TMPDIR: workspace,
          LANG: "en_US.UTF-8",
          TERM: "dumb",
        },
        stdio: ["pipe", "pipe", "pipe", "pipe"],
      },
    );
  }
  /** Workspaces are disposable; nothing in one is expected to survive. */
  discard(workspace: string) {
    if (workspace.includes("asgard-run-"))
      rmSync(workspace, { recursive: true, force: true });
  }
}
