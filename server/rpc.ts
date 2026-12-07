// A short-lived pi in RPC mode, for answers only a running pi has: its command list, and the
// output of extension commands. Dialogs go to the caller that takes them; the rest are cancelled.
// `PI_WORKFLOW_RUN` keeps the workflows extension from watching or reporting runs.
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { piEnv, piLaunch } from "./pi";
import { projectTrusted } from "./trust";

const DIALOG_METHODS = new Set(["select", "confirm", "input", "editor"]);

export interface Notice {
  level: string;
  text: string;
}

export interface PiRpc {
  closed: Promise<Error>;
  /** Sends one RPC command and resolves with its response record. */
  request(record: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Notifications that extensions sent since the session started. */
  notices: Notice[];
  onNotice?: (notice: Notice) => void;
  /** Whether a dialog was cancelled because no UI can answer it. */
  dialogs: number;
  /** Receives each `extension_ui_request` dialog; while unset, dialogs are cancelled. */
  onDialog: ((request: Record<string, unknown>) => void) | null;
  /** Answers a dialog with an `extension_ui_response`: `{value}`, `{confirmed}`, or `{cancelled: true}`. */
  respond(id: string, answer: Record<string, unknown>): void;
}

/** Runs `work` against a new pi; `timeoutMs` null leaves the time limit to `work`. */
export function withPiRpc<T>(
  cwd: string,
  work: (rpc: PiRpc) => Promise<T>,
  timeoutMs: number | null = 60_000,
  options: { args?: string[]; env?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) throw new Error("Pi RPC cancelled.");
    const [binary, ...args] = piLaunch([
      "--mode", "rpc", "--no-session", projectTrusted(cwd) ? "--approve" : "--no-approve", ...(options.args ?? []),
    ]);
    const child = spawn(binary, args, {
      cwd,
      env: piEnv({ PI_WORKFLOW_RUN: "paseo", PI_OFFLINE: "1", ...options.env }),
      stdio: ["pipe", "pipe", "ignore"],
    });
    const pending = new Map<string, { resolve: (record: Record<string, unknown>) => void; reject: (error: Error) => void }>();
    let closeRpc!: (error: Error) => void;
    const closed = new Promise<Error>((resolve) => { closeRpc = resolve; });
    const rpc: PiRpc = { closed, notices: [], dialogs: 0, onDialog: null, request: () => Promise.reject(new Error("closed")), respond: () => {} };
    let next = 0;
    let buffer = "";
    let settled = false;
    const finish = (error: Error | null, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      const reason = error ?? new Error("Pi RPC closed");
      closeRpc(reason);
      for (const request of pending.values()) request.reject(reason);
      pending.clear();
      child.stdin.end();
      setTimeout(() => child.kill("SIGTERM"), 500).unref();
      setTimeout(() => child.kill("SIGKILL"), 3500).unref();
      if (error) reject(error);
      else resolve(value as T);
    };
    const timer = timeoutMs === null ? undefined : setTimeout(() => finish(new Error("pi did not answer in time")), timeoutMs);
    const abort = () => finish(new Error("Pi RPC cancelled."));
    options.signal?.addEventListener("abort", abort, { once: true });
    const send = (record: unknown) => {
      if (!child.stdin.destroyed) child.stdin.write(`${JSON.stringify(record)}\n`);
    };
    rpc.request = (record) =>
      new Promise((resolve, reject) => {
        if (settled) {
          reject(new Error("Pi RPC closed"));
          return;
        }
        const id = `r${next++}`;
        pending.set(id, { resolve, reject });
        send({ ...record, id });
      });
    rpc.respond = (id, answer) => send({ type: "extension_ui_response", id, ...answer });
    child.stdin.on("error", (error) => finish(error));
    child.on("error", (error) => finish(error));
    child.on("close", (code) => finish(new Error(`pi exited (${code}) before it answered`)));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (!line.startsWith("{")) continue;
        let message: Record<string, unknown>;
        try {
          message = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (message.type === "extension_ui_request") {
          if (DIALOG_METHODS.has(String(message.method))) {
            if (rpc.onDialog) {
              rpc.onDialog(message);
            } else {
              rpc.dialogs += 1;
              send({ type: "extension_ui_response", id: message.id, cancelled: true });
            }
          } else if (message.method === "notify" && typeof message.message === "string") {
            const notice = { level: String(message.notifyType ?? "info"), text: message.message };
            rpc.notices.push(notice);
            rpc.onNotice?.(notice);
          }
          continue;
        }
        if (message.type === "response" && typeof message.id === "string") {
          pending.get(message.id)?.resolve(message);
          pending.delete(message.id);
        }
      }
    });
    Promise.resolve().then(() => work(rpc)).then(
      (value) => finish(null, value),
      (error: Error) => finish(error),
    );
  });
}

export interface PiCommand {
  name: string;
  description?: string;
  source: string;
  sourceInfo?: { path?: string; source?: string; scope?: string };
}

export async function getPiCommands(rpc: PiRpc): Promise<PiCommand[]> {
  const reply = await rpc.request({ type: "get_commands" });
  const data = reply.data as { commands?: PiCommand[] } | undefined;
  if (reply.success !== true || !Array.isArray(data?.commands)) {
    throw new Error(String(reply.error ?? "Pi did not return its commands."));
  }
  return data.commands;
}

/** Allows a local extension command to run in an agent directory without configured models. */
export const rpcBootstrap = String.raw`
  pi.registerProvider("paseo-rpc-bootstrap", {
    baseUrl: "http://127.0.0.1:1",
    api: "openai-completions",
    apiKey: "paseo-local-placeholder",
    models: [{ id: "rpc", name: "Paseo RPC", contextWindow: 1024, maxTokens: 64, input: ["text"] }],
  });
`;

export async function withPiExtension<T>(
  name: string,
  source: string,
  work: (rpc: PiRpc) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), "paseo-pi-"));
  try {
    const extension = path.join(directory, name + ".mjs");
    await writeFile(extension, source);
    return await withPiRpc(directory, async (rpc) => {
      const commands = await getPiCommands(rpc);
      if (!commands.some((item) => item.name === name && item.source === "extension")) {
        throw new Error("Pi could not load extension command /" + name + ".");
      }
      return work(rpc);
    }, signal ? null : 20_000, {
      args: ["--no-extensions", "--extension", extension],
      signal,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function requestPiExtension(
  rpc: PiRpc,
  name: string,
  input: unknown,
  onEvent?: (kind: string, value: unknown) => void,
): Promise<unknown> {
  const completion = new Promise<{ value?: unknown; error?: string }>((resolve) => {
    rpc.onNotice = ({ text }) => {
      let notice: { kind?: string; value?: unknown } | null;
      try { notice = JSON.parse(text); } catch { return; }
      if (notice?.kind === "error" && typeof notice.value === "string") resolve({ error: notice.value });
      else if (notice?.kind === "result") resolve({ value: notice.value });
      else if (notice?.kind) onEvent?.(notice.kind, notice.value);
    };
  });
  const reply = await rpc.request({ type: "prompt", message: "/" + name + " " + JSON.stringify(input) });
  if (reply.success !== true) throw new Error("Pi rejected the request to /" + name + ".");
  const { value, error } = await Promise.race([
    completion,
    rpc.closed.then((error) => ({ value: undefined, error: error.message })),
  ]);
  if (error || value === undefined) throw new Error(error ?? "Pi did not complete /" + name + ".");
  return value;
}
