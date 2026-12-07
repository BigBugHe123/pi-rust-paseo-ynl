// pi itself and its extensions: version, doctor, updates, models, settings files, sessions,
// stats, usage, and installed or marketplace extensions.
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type {
  AuthCheck,
  authCheckRpc,
  AuthTarget,
  CommandResult,
  defaultsWriteRpc,
  doctorRpc,
  ExtensionAction,
  ExtensionInfo,
  extensionsInfoRpc,
  extensionsListRpc,
  extensionsRunRpc,
  extensionsSearchRpc,
  ModelInfo,
  modelsRpc,
  PackageInfo,
  ScopeName,
  sessionsListRpc,
  sessionsPruneRpc,
  sessionsRemoveRpc,
  settingsReadRpc,
  settingsWriteRpc,
  statsRpc,
  updateRpc,
  usageRpc,
} from "../shared/contracts";
import type { PaseoApi } from "./paseo";
import { prettyJson, readText, writeAtomic } from "./fsutil";
import { parseExtensionList, parseInfo, parseModels, parsePackageList, parseSearch } from "./parse";
import { agentDir, forgetVersion, piCommand, piJson, projectDir, providerAgentDir, runPi } from "./pi";

function requireCwd(scope: ScopeName, cwd: string | undefined): string | undefined {
  if (scope === "project" && !cwd) throw new Error("Project scope needs a working directory.");
  return cwd;
}

/** `-l` and `--approve` for project scope: choosing a project in Paseo trusts it for this command. */
function scopeFlags(scope: ScopeName): string[] {
  return scope === "project" ? ["-l", "--approve"] : [];
}

export function settingsPath(scope: ScopeName, cwd?: string): string {
  if (scope === "global") return path.join(agentDir(), "settings.json");
  const dir = requireCwd(scope, cwd);
  return path.join(projectDir(dir as string), "settings.json");
}

export async function readSettingsObject(scope: ScopeName, cwd?: string): Promise<Record<string, unknown>> {
  return readSettingsFile(settingsPath(scope, cwd));
}

export async function readSettingsFile(file: string): Promise<Record<string, unknown>> {
  const text = await readText(file);
  if (!text?.trim()) return {};
  const value = JSON.parse(text) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path.basename(file)} is not a JSON object`);
  return value as Record<string, unknown>;
}

const settingsWrites = new Map<string, Promise<boolean>>();

export async function writeSettingsFile(
  file: string,
  nextValue: () => unknown | Promise<unknown>,
  mode?: number,
): Promise<boolean> {
  const previous = settingsWrites.get(file) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(async () => {
    const value = await nextValue();
    if (value === undefined) return false;
    await writeAtomic(file, prettyJson(value), mode);
    return true;
  });
  settingsWrites.set(file, pending);
  try {
    return await pending;
  } finally {
    if (settingsWrites.get(file) === pending) settingsWrites.delete(file);
  }
}

// Overview ----------------------------------------------------------------------------------

export async function doctor({ cwd }: RpcInput<typeof doctorRpc>): Promise<RpcOutput<typeof doctorRpc>> {
  try {
    const report = await piJson<Record<string, unknown>>(["doctor", "--json"], { cwd, timeoutMs: 60_000 });
    return { report, error: null };
  } catch (error) {
    return { report: null, error: (error as Error).message };
  }
}

/** `pi auth check` arguments: read-only (`--no-refresh`), and never `--credentials`. */
export function authCheckArgs({ provider, model }: AuthTarget): string[] {
  const args = ["auth", "check"];
  if (provider) args.push("--provider", provider);
  if (model) args.push("--model", model);
  return [...args, "--json", "--no-refresh"];
}

/** pi exits 0 when ready, 1 when not ready, and 2 when invalid; the JSON answer says which. */
async function checkTarget(target: AuthTarget): Promise<AuthCheck> {
  const requested = target.provider ?? target.model ?? "";
  const result = await runPi(authCheckArgs(target), { timeoutMs: 30_000 });
  let answer: Record<string, unknown> = {};
  try {
    answer = { ...JSON.parse(result.stdout) };
  } catch {
    answer = {};
  }
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  if (answer.status === "ready" || answer.status === "not_ready" || answer.status === "invalid") {
    return { status: answer.status, provider: text(answer.provider) ?? requested, authType: text(answer.authType), reason: text(answer.reason), error: null };
  }
  const error = result.stderr.trim().replace(/^Error:\s*/, "") || `pi auth check exited with ${result.code ?? "no code"}${result.timedOut ? " (timed out)" : ""}`;
  return { status: "failed", provider: requested, authType: null, reason: null, error };
}

export async function authCheck({ targets }: RpcInput<typeof authCheckRpc>): Promise<RpcOutput<typeof authCheckRpc>> {
  return { results: await Promise.all(targets.map(checkTarget)) };
}

export async function update({ target, force }: RpcInput<typeof updateRpc>): Promise<RpcOutput<typeof updateRpc>> {
  const flag = { self: "--self", extensions: "--extensions", models: "--models", all: "--all" }[target];
  const args = ["update", flag];
  if (force && (target === "self" || target === "all")) args.push("--force");
  const result = await piCommand(args, { timeoutMs: 600_000 });
  if (target === "self" || target === "all") forgetVersion();
  if (target === "models" || target === "all") invalidateModelCache();
  return result;
}

let modelCache = new Map<string, { at: number; models: ModelInfo[] }>();
const MODEL_TTL_MS = 5 * 60_000;

export async function listModels({ refresh = false, directory = agentDir() } = {}): Promise<ModelInfo[]> {
  const cache = modelCache;
  const cached = cache.get(directory);
  if (!refresh && cached && Date.now() - cached.at < MODEL_TTL_MS) return cached.models;
  const result = await runPi(["--list-models"], {
    timeoutMs: 60_000,
    env: { PI_OFFLINE: "1", PI_CODING_AGENT_DIR: directory },
  });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `pi --list-models exited with ${result.code}`);
  const models = parseModels(result.stdout);
  cache.set(directory, { at: Date.now(), models });
  return models;
}

export function invalidateModelCache(): void {
  modelCache = new Map();
}

export async function models(
  { refresh, scope }: RpcInput<typeof modelsRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof modelsRpc>> {
  try {
    const directory = scope === "chat" ? await providerAgentDir(paseo) : undefined;
    return { models: await listModels({ refresh, directory }), error: null };
  } catch (error) {
    return { models: [], error: (error as Error).message };
  }
}

export async function readSettings({ scope, cwd }: RpcInput<typeof settingsReadRpc>): Promise<RpcOutput<typeof settingsReadRpc>> {
  const file = settingsPath(scope, cwd);
  const text = await readText(file);
  return { path: file, exists: text !== null, text: text ?? "{}\n" };
}

export async function writeSettings({ scope, cwd, text }: RpcInput<typeof settingsWriteRpc>): Promise<RpcOutput<typeof settingsWriteRpc>> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`settings.json is not valid JSON: ${(error as Error).message}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("settings.json must be a JSON object");
  const file = settingsPath(scope, cwd);
  await writeSettingsFile(file, () => value);
  invalidateModelCache();
  return { path: file };
}

export async function writeDefaults(input: RpcInput<typeof defaultsWriteRpc>, file = settingsPath("global")): Promise<RpcOutput<typeof defaultsWriteRpc>> {
  const keys = { provider: "defaultProvider", model: "defaultModel", thinking: "defaultThinkingLevel" } as const;
  await writeSettingsFile(file, async () => {
    const settings = await readSettingsFile(file);
    for (const [field, key] of Object.entries(keys) as [keyof typeof keys, string][]) {
      const value = input[field];
      if (value === undefined) continue;
      if (value === null || value.trim() === "") delete settings[key];
      else settings[key] = value.trim();
    }
    return settings;
  });
  return { path: file };
}

// Sessions, stats, usage ---------------------------------------------------------------------

interface RawSession {
  id: string;
  shortId?: string;
  path: string;
  cwd?: string;
  name?: string | null;
  firstMessage?: string | null;
  created?: string | null;
  modified?: string | null;
  messageCount?: number;
  cost?: number;
}

export async function listSessions({ cwd, all, limit }: RpcInput<typeof sessionsListRpc>): Promise<RpcOutput<typeof sessionsListRpc>> {
  const args = ["sessions", "list", "--json"];
  if (all) args.push("--all");
  args.push("--limit", String(limit ?? 100));
  const raw = await piJson<RawSession[]>(args, { cwd, timeoutMs: 60_000 });
  return {
    sessions: raw.map((session) => ({
      id: session.id,
      shortId: session.shortId ?? session.id.slice(0, 10),
      path: session.path,
      cwd: session.cwd ?? "",
      name: session.name ?? null,
      firstMessage: (session.firstMessage ?? "").slice(0, 500),
      created: session.created ?? null,
      modified: session.modified ?? null,
      messageCount: session.messageCount ?? 0,
      cost: session.cost ?? 0,
    })),
  };
}

export function removeSessions({ cwd, all, ids }: RpcInput<typeof sessionsRemoveRpc>): Promise<CommandResult> {
  const args = ["sessions", "rm", ...ids, "--yes"];
  if (all) args.push("--all");
  return piCommand(args, { cwd, timeoutMs: 60_000 });
}

export function pruneSessions({ cwd, all, olderThan, dryRun }: RpcInput<typeof sessionsPruneRpc>): Promise<CommandResult> {
  const args = ["sessions", "prune", "--older-than", olderThan];
  if (dryRun) args.push("--dry-run");
  else args.push("--yes");
  if (all) args.push("--all");
  return piCommand(args, { cwd, timeoutMs: 120_000 });
}

export async function stats({ cwd, all, since }: RpcInput<typeof statsRpc>): Promise<RpcOutput<typeof statsRpc>> {
  try {
    const args = ["stats", "--json"];
    if (all) args.push("--all");
    if (since) args.push("--since", since);
    return { report: await piJson<Record<string, unknown>>(args, { cwd, timeoutMs: 120_000 }), error: null };
  } catch (error) {
    return { report: null, error: (error as Error).message };
  }
}

export async function usage(_input: RpcInput<typeof usageRpc>): Promise<RpcOutput<typeof usageRpc>> {
  try {
    return { report: await piJson(["usage", "--json"], { timeoutMs: 60_000 }), error: null };
  } catch (error) {
    return { report: null, error: (error as Error).message };
  }
}

// Extensions --------------------------------------------------------------------------------

async function describeExtensions(extensions: ExtensionInfo[], packages: PackageInfo[], scope: ScopeName): Promise<ExtensionInfo[]> {
  const descriptions = new Map<string, Promise<string | undefined>>();
  const readDescription = (directory: string) => {
    const file = path.join(directory, "package.json");
    const existing = descriptions.get(file);
    if (existing) return existing;
    const description = readText(file).then((text) => {
      const manifest = JSON.parse(text?.replace(/^\uFEFF/, "") ?? "null") as { description?: unknown } | null;
      return typeof manifest?.description === "string" ? manifest.description.trim() || undefined : undefined;
    }).catch(() => undefined);
    descriptions.set(file, description);
    return description;
  };

  return Promise.all(extensions.map(async (ext) => {
    const absolute = path.isAbsolute(ext.reference);
    // Files identify their own package root. Native references identify a configured source.
    const roots = packages.filter((pkg) => pkg.source === ext.source && pkg.path && (scope === "project" || pkg.scope === "global"));
    const pkg = absolute
      ? roots.find((pkg) => {
        const relative = pkg.path ? path.relative(pkg.path, ext.reference) : "";
        return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
      })
      : roots.find((pkg) => pkg.scope === scope) ?? roots[0];
    if (pkg?.path) {
      const description = await readDescription(pkg.path);
      if (description) return { ...ext, description };
    }
    if (!absolute) return ext;

    const parent = path.dirname(path.resolve(ext.reference));
    const parts = parent.split(path.sep);
    const extensionsIndex = parts.lastIndexOf("extensions");
    const root = extensionsIndex < 0 ? parent : parts.slice(0, extensionsIndex + 1).join(path.sep);
    for (let directory = parent; ; directory = path.dirname(directory)) {
      const description = await readDescription(directory);
      if (description) return { ...ext, description };
      if (directory === root) return ext;
    }
  }));
}

export async function listExtensions({ scope, cwd }: RpcInput<typeof extensionsListRpc>): Promise<RpcOutput<typeof extensionsListRpc>> {
  requireCwd(scope, cwd);
  const flags = scopeFlags(scope);
  const [extensions, packages] = await Promise.all([
    runPi(["extensions", "list", ...flags], { cwd, timeoutMs: 60_000, env: { PI_OFFLINE: "1" } }),
    runPi(["list", ...(scope === "project" ? ["--approve"] : [])], { cwd, timeoutMs: 60_000, env: { PI_OFFLINE: "1" } }),
  ]);
  if (extensions.code !== 0) throw new Error(extensions.stderr.trim() || "pi extensions list failed");
  const installedPackages = packages.code === 0 ? parsePackageList(packages.stdout) : [];
  return {
    extensions: await describeExtensions(parseExtensionList(extensions.stdout), installedPackages, scope),
    packages: installedPackages,
  };
}

export async function searchExtensions({ query }: RpcInput<typeof extensionsSearchRpc>): Promise<RpcOutput<typeof extensionsSearchRpc>> {
  const args = ["extensions", "search"];
  if (query.trim()) args.push(query.trim());
  const result = await runPi(args, { timeoutMs: 60_000 });
  if (result.code !== 0) {
    return { results: [], error: (result.stderr.trim() || result.stdout.trim() || "search failed").split("\n").slice(-3).join("\n") };
  }
  return { results: parseSearch(result.stdout), error: null };
}

export async function extensionInfo({ name }: RpcInput<typeof extensionsInfoRpc>): Promise<RpcOutput<typeof extensionsInfoRpc>> {
  const result = await runPi(["extensions", "info", name], { timeoutMs: 60_000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `no extension ${name}`);
  return { ...parseInfo(result.stdout), text: result.stdout.trim() };
}

/** Runs `pi install|remove|update` or `pi extensions enable|disable` in the chosen scope. */
export function extensionCommand(action: ExtensionAction, target: string, scope: ScopeName, cwd?: string): Promise<CommandResult> {
  requireCwd(scope, cwd);
  const flags = scopeFlags(scope);
  const args: Record<ExtensionAction, string[]> = {
    install: ["install", target, ...flags],
    remove: ["remove", target, ...flags],
    enable: ["extensions", "enable", target, ...flags],
    disable: ["extensions", "disable", target, ...flags],
    update: ["update", "--extension", target, ...(scope === "project" ? ["--approve"] : [])],
  };
  return piCommand(args[action], { cwd, timeoutMs: action === "enable" || action === "disable" ? 60_000 : 600_000 });
}

export function runExtension({ action, target, scope, cwd }: RpcInput<typeof extensionsRunRpc>): Promise<RpcOutput<typeof extensionsRunRpc>> {
  return extensionCommand(action, target.trim(), scope, cwd);
}
