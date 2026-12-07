import path from "node:path";
import type { CommandResult } from "../shared/contracts";
import { currentPi, piCacheKey, piLaunch, runProgram, which, type RunOptions, type RunResult } from "./pi";
import { requestPiExtension, rpcBootstrap, withPiExtension } from "./rpc";

const executableCommand = "paseo-pi-executable";
const executableExtension = `
import process from "node:process";
export default function (pi) {
  ${rpcBootstrap}
  pi.registerCommand("${executableCommand}", {
    handler(_args, ctx) {
      ctx.ui.notify(JSON.stringify({ kind: "result", value: process.execPath }));
    },
  });
}
`;

const executables = new Map<string, Promise<string>>();

/** Pi subcommands and workflow runners need the binary itself, without session launch arguments. */
export function piExecutable(): Promise<string> {
  if (currentPi().command.length === 1) {
    const [binary] = piLaunch([]);
    return Promise.resolve(binary);
  }

  const key = piCacheKey();
  const cached = executables.get(key);
  if (cached) return cached;
  const pending = withPiExtension(executableCommand, executableExtension, async (rpc) => {
    const executable = await requestPiExtension(rpc, executableCommand, {});
    const file = typeof executable === "string" && path.isAbsolute(executable) ? which(executable) : null;
    if (!file) throw new Error("The Paseo Pi provider did not return its executable.");
    return file;
  }).finally(() => {
    executables.delete(key);
  });
  executables.set(key, pending);
  return pending;
}

export async function runPi(args: string[], options: RunOptions = {}): Promise<RunResult> {
  return runProgram(await piExecutable(), args, { timeoutMs: 120_000, ...options });
}

export async function piCommand(args: string[], options: RunOptions = {}): Promise<CommandResult> {
  const result = await runPi(args, options);
  const output = [result.stdout.trimEnd(), result.stderr.trimEnd()].filter(Boolean).join("\n");
  const suffix = result.timedOut ? "\n(timed out)" : "";
  return { ok: result.code === 0 && !result.timedOut, code: result.code, output: output + suffix };
}

export async function piJson<T = unknown>(args: string[], options: RunOptions = {}): Promise<T> {
  const result = await runPi(args, options);
  const text = result.stdout.trim();
  try {
    return JSON.parse(text) as T;
  } catch {
    const detail = (result.stderr.trim() || text).split("\n").slice(-5).join("\n");
    throw new Error(`pi ${args.join(" ")} failed${result.code !== null ? ` (exit ${result.code})` : ""}: ${detail}`);
  }
}

let versionCache: { key: string; version: string } | undefined;

export async function piVersion(): Promise<string | null> {
  const key = piCacheKey();
  if (versionCache?.key === key) return versionCache.version;
  const result = await runPi(["--version"], { timeoutMs: 15_000 });
  const version = result.code === 0 ? result.stdout.trim().split(/\s+/).pop() || null : null;
  if (version) versionCache = { key, version };
  return version;
}

export function forgetVersion(): void {
  versionCache = undefined;
}
