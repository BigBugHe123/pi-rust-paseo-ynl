// Pi launch configuration for one Paseo operation.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import type { PaseoApi } from "./paseo";

export function expandHome(value: string): string {
  if (value === "~") return homedir();
  if (value.startsWith("~/")) return path.join(homedir(), value.slice(2));
  return value;
}

export interface PiProvider {
  command: [string, ...string[]];
  env: Record<string, string>;
  directory: string;
}

const providerContext = new AsyncLocalStorage<PiProvider>();
const providerSchema = z.object({
  command: z.tuple([z.string().min(1)]).rest(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
});

function defaultPiCommand(daemonEnv: Record<string, string>): string {
  return daemonEnv.PI_COMMAND ?? process.env.PI_COMMAND ?? "pi";
}

function resolvePi(provider?: unknown, daemonEnv: Record<string, string> = {}): PiProvider {
  const { command, env: configuredEnv } = providerSchema.parse(provider ?? {});
  const env = { ...daemonEnv, ...configuredEnv };
  const configuredDir = env.PI_CODING_AGENT_DIR ?? process.env.PI_CODING_AGENT_DIR;
  const directory = configuredDir
    ? path.resolve(expandHome(configuredDir))
    : path.join(homedir(), ".pi", "agent");
  return {
    command: command ?? [defaultPiCommand(daemonEnv)],
    env: { ...env, PI_CODING_AGENT_DIR: directory },
    directory,
  };
}

export async function withPiProvider<T>(paseo: PaseoApi, work: () => T | Promise<T>): Promise<T> {
  const { config } = await paseo.config.get();
  return providerContext.run(resolvePi(config.providers?.pi, config.envOverrides), work);
}

export function currentPi(): PiProvider {
  return providerContext.getStore() ?? resolvePi();
}

export function agentDir(): string {
  return currentPi().directory;
}

export function piCacheKey(cwd?: string): string {
  return createHash("sha256").update(JSON.stringify([currentPi(), cwd])).digest("hex");
}

/** `<cwd>/.pi`, the directory of project settings and project workflows. */
export function projectDir(cwd: string): string {
  return path.join(cwd, ".pi");
}

function executable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Resolves a configured executable using the Pi provider environment. */
export function which(name: string): string | null {
  const dirs = (currentPi().env.PATH ?? process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const expanded = expandHome(name);
  if (path.isAbsolute(expanded) || expanded.includes("/") || expanded.includes(path.sep)) {
    const file = path.resolve(expanded);
    return executable(file) ? file : null;
  }
  const names = process.platform === "win32" ? [`${name}.exe`, `${name}.cmd`, name] : [name];
  for (const dir of dirs) {
    for (const candidate of names) {
      const file = path.join(dir, candidate);
      if (executable(file)) return file;
    }
  }
  return null;
}

export async function setPiExecutable(command: string, paseo: PaseoApi) {
  const executable = command ? which(command) : undefined;
  if (command && !executable) throw new Error("Pi executable not found or not executable.");

  const { config } = await paseo.config.get();
  const [previous, ...args] = resolvePi(config.providers?.pi, config.envOverrides).command;
  const next = executable ?? defaultPiCommand(config.envOverrides ?? {});
  if (next === previous) return { command: next, changed: false };

  await paseo.config.patch({ providers: { pi: { command: [next, ...args] } } });
  return { command: next, changed: true };
}

export function piCommandPath(): string | null {
  return which(currentPi().command[0]);
}

export function piLaunch(args: string[]): [string, ...string[]] {
  const [, ...prefix] = currentPi().command;
  const binary = piCommandPath();
  if (!binary) throw new Error("Pi was not found. Configure the Pi provider in Paseo or put pi on the daemon's PATH.");
  return [binary, ...prefix, ...args];
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

/** Environment shared by Pi, the workflow runner, and Pi's extension processes. */
export function piEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...currentPi().env, ...extra, NO_COLOR: "1", CLICOLOR: "0" };
  delete env.FORCE_COLOR;
  return env;
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
  input?: string;
  signal?: AbortSignal;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const MAX_OUTPUT = 4 * 1024 * 1024;

/** Runs a program without a shell and collects its output. */
export function runProgram(program: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd: options.cwd,
      env: piEnv(options.env),
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      signal: options.signal,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk;
    });
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 3000).unref();
        }, options.timeoutMs)
      : null;
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout: stripAnsi(stdout), stderr: stripAnsi(stderr), timedOut });
    });
    if (options.input !== undefined) {
      child.stdin?.end(options.input);
    }
  });
}
