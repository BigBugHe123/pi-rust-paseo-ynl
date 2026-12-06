import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";
import { PI_BASIC_TOOL_NAMES, PI_PERMISSION_MODES, PiThinkingLevelSchema, type defaultToolsReadRpc, type defaultToolsWriteRpc } from "../shared/contracts";
import { invalidateModelCache, readSettingsFile, writeSettingsFile } from "./manage";
import type { PaseoApi } from "./paseo";
import { providerAgentDir } from "./pi";

const DefaultToolsSchema = z.array(z.string());
const PI_DEFAULT_TOOLS = ["read", "bash", "edit", "write"];
const available = PI_BASIC_TOOL_NAMES.filter((tool) => tool !== "powershell" || process.platform === "win32");
const editable = new Set<string>(available);

export async function providerSettingsFile(paseo: PaseoApi): Promise<string> {
  return path.join(await providerAgentDir(paseo), "settings.json");
}

const PaseoSettingsSchema = z.object({ permissionMode: z.enum(PI_PERMISSION_MODES).optional() }).passthrough();

/** Pi starts from its built-in list when all entries are additions or removals. */
function resolveDefaultTools(entries: string[]): Set<string> {
  const isModifier = (entry: string) => entry.startsWith("+") || entry.startsWith("-");
  const names = entries.filter((entry) => !isModifier(entry));
  const enabled = new Set(names.length || entries.length === 0 ? names : PI_DEFAULT_TOOLS);
  for (const entry of entries) {
    if (entry.startsWith("+") && entry.length > 1) enabled.add(entry.slice(1));
    if (entry.startsWith("-")) enabled.delete(entry.slice(1));
  }
  return enabled;
}

export async function readDefaultTools(
  _input: RpcInput<typeof defaultToolsReadRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof defaultToolsReadRpc>> {
  const file = await providerSettingsFile(paseo);
  const settings = await readSettingsFile(file);
  const configured = settings.defaultTools !== undefined && settings.defaultTools !== null;
  const selected = configured
    ? resolveDefaultTools(DefaultToolsSchema.parse(settings.defaultTools))
    : new Set(PI_DEFAULT_TOOLS);
  const paseoSettings = PaseoSettingsSchema.safeParse(settings.paseo ?? {});
  return {
    path: file,
    available,
    selected: available.filter((tool) => selected.has(tool)),
    configured,
    model: typeof settings.defaultModel === "string" && settings.defaultModel
      ? { provider: typeof settings.defaultProvider === "string" ? settings.defaultProvider : "", id: settings.defaultModel }
      : null,
    thinking: PiThinkingLevelSchema.safeParse(settings.defaultThinkingLevel).data ?? null,
    permissionMode: paseoSettings.success ? (paseoSettings.data.permissionMode ?? "auto") : "auto",
  };
}

export async function writeDefaultTools(
  input: RpcInput<typeof defaultToolsWriteRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof defaultToolsWriteRpc>> {
  const file = await providerSettingsFile(paseo);
  if (file !== input.path) throw new Error("The Pi settings file has changed. Reload this screen before saving.");
  if (input.selected?.some((tool) => !editable.has(tool))) throw new Error("A selected tool is unavailable on this host.");
  await writeSettingsFile(file, async () => {
    const settings = await readSettingsFile(file);
    if (input.selected) {
      const current = resolveDefaultTools(DefaultToolsSchema.parse(settings.defaultTools ?? []));
      const otherTools = [...current].filter((name) => !editable.has(name));
      settings.defaultTools = [...new Set([...input.selected, ...otherTools])];
    }
    if (input.permissionMode) {
      const current = z.record(z.string(), z.unknown()).parse(settings.paseo ?? {});
      settings.paseo = { ...current, permissionMode: input.permissionMode };
    }
    if (input.model !== undefined) {
      if (input.model?.provider) settings.defaultProvider = input.model.provider;
      else delete settings.defaultProvider;
      if (input.model) settings.defaultModel = input.model.id;
      else delete settings.defaultModel;
    }
    if (input.thinking !== undefined) {
      if (input.thinking === null) delete settings.defaultThinkingLevel;
      else settings.defaultThinkingLevel = input.thinking;
    }
    return settings;
  });
  if (input.model === undefined && input.thinking === undefined) return { path: file };
  return { path: file, refreshError: await refreshPiModels(paseo) };
}

export async function refreshPiModels(paseo: PaseoApi): Promise<string | undefined> {
  invalidateModelCache();
  try {
    const result = await paseo.providers.refresh({ providers: ["pi"] });
    return result.acknowledged ? undefined : "Paseo did not acknowledge the model catalog refresh";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
