import path from "node:path";
import type { ScopeName } from "../shared/contracts";
import { prettyJson, readText, withPiConfigLock, writeAtomic } from "./fsutil";
import { agentDir, projectDir } from "./pi";

export function settingsPath(scope: ScopeName, cwd?: string): string {
  if (scope === "global") return path.join(agentDir(), "settings.json");
  if (!cwd) throw new Error("Project scope needs a working directory.");
  return path.join(projectDir(cwd), "settings.json");
}

export async function readSettingsObject(scope: ScopeName, cwd?: string): Promise<Record<string, unknown>> {
  return readSettingsFile(settingsPath(scope, cwd));
}

export async function readSettingsFile(file: string): Promise<Record<string, unknown>> {
  return parseConfigObject(file, await readText(file));
}

export function parseConfigObject(file: string, text: string | null): Record<string, unknown> {
  if (!text?.trim()) return {};
  const value = JSON.parse(text.replace(/^\uFEFF/, "")) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path.basename(file)} is not a JSON object`);
  return value as Record<string, unknown>;
}

const fileWrites = new Map<string, Promise<boolean>>();

export async function writeJsonFile(
  file: string,
  nextValue: () => unknown | Promise<unknown>,
  { mode, lock = false }: { mode?: number; lock?: boolean } = {},
): Promise<boolean> {
  const previous = fileWrites.get(file) ?? Promise.resolve();
  const write = async () => {
    const value = await nextValue();
    if (value === undefined) return false;
    await writeAtomic(file, prettyJson(value), mode);
    return true;
  };
  const pending = previous.catch(() => {}).then(() => lock ? withPiConfigLock(file, write) : write());
  fileWrites.set(file, pending);
  try {
    return await pending;
  } finally {
    if (fileWrites.get(file) === pending) fileWrites.delete(file);
  }
}

export function editPiSettings(
  file: string,
  edit: (settings: Record<string, unknown>) => void,
): Promise<boolean> {
  return writeJsonFile(file, async () => {
    const settings = await readSettingsFile(file);
    edit(settings);
    return settings;
  }, { lock: true });
}
