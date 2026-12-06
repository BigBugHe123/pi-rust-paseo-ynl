import path from "node:path";
import { mkdir, rmdir } from "node:fs/promises";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";
import {
  customModelDetailsRpc,
  CUSTOM_MODEL_DEFAULT_CONTEXT,
  CUSTOM_MODEL_DEFAULT_MAX_TOKENS,
  MODEL_COST_FIELDS,
  type addCustomModelRpc,
  type configuredModelsRpc,
  type importModelsRpc,
  type manageCustomModelRpc,
  type setModelProviderKeyRpc,
} from "../shared/contracts";
import { THINKING_LEVELS } from "../shared/workflow";
import { refreshPiModels } from "./default-tools";
import { listModels, readSettingsFile, writeSettingsFile } from "./manage";
import type { PaseoApi } from "./paseo";
import { providerAgentDir } from "./pi";

const record = z.record(z.string(), z.unknown());

const providersSchema = z.record(
  z.string(),
  z
    .object({
      baseUrl: z.string().optional(),
      api: z.string().optional(),
      apiKey: z.string().optional(),
      headers: z.record(z.string(), z.string()).optional(),
      models: z.array(z.object({ id: z.string() }).passthrough()).optional(),
    })
    .passthrough(),
);

type Providers = z.infer<typeof providersSchema>;
type ProviderConnection = Pick<RpcInput<typeof addCustomModelRpc>, "provider" | "baseUrl" | "api">;
type ModelHeaders = RpcInput<typeof addCustomModelRpc>["headers"];

async function modelConfigFile(paseo: PaseoApi): Promise<string> {
  return path.join(await providerAgentDir(paseo), "models.json");
}

async function readModelConfig(file: string) {
  const config = await readSettingsFile(file);
  return { config, providers: providersSchema.parse(config.providers ?? {}) };
}

async function updateModelConfig(
  file: string,
  paseo: PaseoApi,
  update: (providers: Providers) => void | false,
) {
  const written = await writeSettingsFile(
    file,
    async () => {
      const { config, providers } = await readModelConfig(file);
      if (update(providers) === false) return undefined;
      return { ...config, providers };
    },
    0o600,
  );
  return { path: file, refreshError: written ? await refreshPiModels(paseo) : undefined };
}

function assertProviderConnection(
  existing: Providers[string] | undefined,
  input: ProviderConnection,
  apiKey?: string,
) {
  if (!existing) return;
  if (
    (existing.baseUrl && existing.baseUrl !== input.baseUrl) ||
    (existing.api && existing.api !== input.api) ||
    (apiKey && existing.apiKey !== apiKey)
  ) {
    throw new Error(
      `Provider ${input.provider} has different connection settings. Use its existing settings or enter a new provider ID.`,
    );
  }
}

function mergeHeaders<Value>(existing: Record<string, Value> | undefined, headers: ModelHeaders) {
  if (!headers?.length) return existing;
  const updates = new Map(headers.map(({ name, value }) => [name.toLowerCase(), { name, value }]));
  const previous = Object.entries<Value>(existing ?? {}).filter(
    ([name]) => !updates.has(name.toLowerCase()),
  );
  return Object.fromEntries<Value | string>([
    ...previous,
    ...Array.from(updates.values(), ({ name, value }) => [name, value] as const),
  ]);
}

function mergeCost(
  cost: NonNullable<RpcInput<typeof addCustomModelRpc>["cost"]>,
  previous?: unknown,
) {
  // Pi requires both input and output as soon as a cost object is present.
  return { input: 0, output: 0, ...record.safeParse(previous).data, ...cost };
}

export async function addCustomModel(
  input: RpcInput<typeof addCustomModelRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof addCustomModelRpc>> {
  return updateModelConfig(await modelConfigFile(paseo), paseo, (providers) => {
    const existing = Object.hasOwn(providers, input.provider)
      ? providers[input.provider]
      : undefined;
    if (existing?.models?.some((model) => model.id === input.id)) {
      throw new Error(`Model ${input.provider}/${input.id} already exists.`);
    }
    assertProviderConnection(existing, input, input.apiKey);
    const provider = existing ?? { apiKey: input.apiKey || undefined };
    providers[input.provider] = {
      ...provider,
      headers: mergeHeaders(existing?.headers, input.providerHeaders),
      models: [
        ...(provider.models ?? []),
        {
          id: input.id,
          name: input.name || input.id,
          reasoning: input.reasoning,
          input: input.imageInput ? ["text", "image"] : ["text"],
          contextWindow: input.contextWindow,
          maxTokens: input.maxTokens,
          cost: input.cost && mergeCost(input.cost),
          headers: mergeHeaders(undefined, input.headers),
          api: input.modelApi ?? (existing?.api ? undefined : input.api),
          baseUrl: input.modelBaseUrl ?? (existing?.baseUrl ? undefined : input.baseUrl),
          thinkingLevelMap: input.thinkingLevelMap,
        },
      ],
    };
  });
}

export async function importModels(
  input: RpcInput<typeof importModelsRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof importModelsRpc>> {
  const file = await modelConfigFile(paseo);
  const catalog = await listModels({ directory: path.dirname(file) });
  const registered = new Set(
    catalog.filter((model) => model.provider === input.provider).map(({ id }) => id),
  );
  let added = 0;
  const result = await updateModelConfig(file, paseo, (providers) => {
    const existing = Object.hasOwn(providers, input.provider)
      ? providers[input.provider]
      : undefined;
    assertProviderConnection(existing, input);
    const models = [...(existing?.models ?? [])];
    for (const { id } of models) registered.add(id);
    for (const model of input.models) {
      if (registered.has(model.id)) continue;
      registered.add(model.id);
      const contextWindow = model.contextWindow ?? CUSTOM_MODEL_DEFAULT_CONTEXT;
      const maxTokens = Math.min(model.maxTokens ?? CUSTOM_MODEL_DEFAULT_MAX_TOKENS, contextWindow);
      models.push({
        id: model.id,
        name: model.name || model.id,
        baseUrl: input.baseUrl,
        api: input.api,
        contextWindow: model.contextWindow,
        maxTokens:
          model.maxTokens !== undefined || maxTokens !== CUSTOM_MODEL_DEFAULT_MAX_TOKENS
            ? maxTokens
            : undefined,
        reasoning: model.reasoning,
        thinkingLevelMap: model.thinkingLevelMap,
        input: model.imageInput ? ["text", "image"] : undefined,
      });
      added++;
    }
    const apiKey = input.apiKey || existing?.apiKey;
    const headers = mergeHeaders(existing?.headers, input.providerHeaders);
    if (
      !added &&
      apiKey === existing?.apiKey &&
      JSON.stringify(headers) === JSON.stringify(existing?.headers)
    ) {
      return false;
    }
    providers[input.provider] = {
      ...existing,
      apiKey,
      headers,
      models: models.length ? models : undefined,
    };
  });
  return { ...result, added };
}

export async function configuredModels(
  _input: RpcInput<typeof configuredModelsRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof configuredModelsRpc>> {
  const { providers } = await readModelConfig(await modelConfigFile(paseo));
  return {
    models: Object.entries(providers).flatMap(([provider, entry]) =>
      (entry.models ?? []).map((model) => ({
        provider,
        id: model.id,
        name: typeof model.name === "string" ? model.name : model.id,
      })),
    ),
  };
}

function visibleBaseUrl(value?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    url.search = url.hash = url.username = url.password = "";
    if (url.protocol === "http:" || url.protocol === "https:") return url.href;
  } catch {
    return undefined;
  }
}

export async function customModelDetails(
  { provider, id }: RpcInput<typeof customModelDetailsRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof customModelDetailsRpc>> {
  const { providers } = await readModelConfig(await modelConfigFile(paseo));
  const connection = Object.hasOwn(providers, provider) ? providers[provider] : undefined;
  const model = connection?.models?.find((entry) => entry.id === id);
  if (!connection || !model) throw new Error("The custom model no longer exists.");
  const fields = customModelDetailsRpc.output.shape;
  const modelBaseUrl = typeof model.baseUrl === "string" ? model.baseUrl.trim() : "";
  const cost = record.safeParse(model.cost).data;
  const thinking = record.safeParse(model.thinkingLevelMap).data;
  return {
    name: fields.name.safeParse(model.name).data,
    baseUrl: /[?#]/.test(modelBaseUrl) ? undefined : fields.baseUrl.safeParse(modelBaseUrl).data,
    inheritedBaseUrl: visibleBaseUrl(connection.baseUrl),
    inheritedApi: connection.api,
    api: fields.api.safeParse(model.api).data,
    contextWindow: fields.contextWindow.safeParse(model.contextWindow).data,
    maxTokens: fields.maxTokens.safeParse(model.maxTokens).data,
    reasoning: fields.reasoning.safeParse(model.reasoning).data,
    imageInput: Array.isArray(model.input) ? model.input.includes("image") : undefined,
    cost:
      cost &&
      fields.cost.safeParse(
        Object.fromEntries(
          MODEL_COST_FIELDS.filter((key) => typeof cost[key] === "number").map((key) => [
            key,
            cost[key],
          ]),
        ),
      ).data,
    thinkingLevelMap:
      thinking &&
      fields.thinkingLevelMap.safeParse(
        Object.fromEntries(
          THINKING_LEVELS.filter((key) => Object.hasOwn(thinking, key)).map((key) => [
            key,
            thinking[key],
          ]),
        ),
      ).data,
  };
}

function editModel(
  provider: Providers[string],
  model: { id: string } & Record<string, unknown>,
  changes: Extract<RpcInput<typeof manageCustomModelRpc>["action"], { type: "edit" }>["changes"],
) {
  const { imageInput, cost, thinkingLevelMap, headers, ...fields } = changes;
  if (fields.baseUrl === null && model.baseUrl && !provider.baseUrl) {
    throw new Error("This model requires an API base URL.");
  }
  if (fields.api === null && model.api && !provider.api) {
    throw new Error("This model requires an API protocol.");
  }
  const next = {
    ...model,
    ...Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        value === null || value === "" ? undefined : value,
      ]),
    ),
  };
  if (imageInput !== undefined) {
    const modalities = Array.isArray(model.input) ? model.input : ["text"];
    const input = imageInput
      ? [...new Set([...modalities, "image"])]
      : modalities.filter((value) => value !== "image");
    next.input = input.length ? input : ["text"];
  }
  if (cost) next.cost = mergeCost(cost, model.cost);
  if (thinkingLevelMap) {
    const old = record.safeParse(model.thinkingLevelMap).data ?? {};
    const remaining = Object.fromEntries(
      Object.entries(old).filter(([level]) => !THINKING_LEVELS.some((known) => known === level)),
    );
    next.thinkingLevelMap = { ...remaining, ...thinkingLevelMap };
  }
  if (headers?.length) next.headers = mergeHeaders(record.safeParse(model.headers).data, headers);
  if (changes.maxTokens !== undefined || changes.contextWindow !== undefined) {
    const maxTokens =
      typeof next.maxTokens === "number" ? next.maxTokens : CUSTOM_MODEL_DEFAULT_MAX_TOKENS;
    const contextWindow =
      typeof next.contextWindow === "number" ? next.contextWindow : CUSTOM_MODEL_DEFAULT_CONTEXT;
    if (maxTokens > contextWindow)
      throw new Error("Maximum output cannot exceed the context window.");
  }
  return next;
}

export async function manageCustomModel(
  { provider, id, action }: RpcInput<typeof manageCustomModelRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof manageCustomModelRpc>> {
  const { refreshError } = await updateModelConfig(
    await modelConfigFile(paseo),
    paseo,
    (providers) => {
      const entry = Object.hasOwn(providers, provider) ? providers[provider] : undefined;
      const models = entry?.models;
      if (!entry || !models?.some((model) => model.id === id))
        throw new Error("The custom model no longer exists.");
      const next =
        action.type === "edit"
          ? models.map((model) =>
              model.id === id ? editModel(entry, model, action.changes) : model,
            )
          : models.filter((model) => model.id !== id);
      const { models: _previousModels, ...connection } = entry;
      if (!next.length && !Object.values(connection).some((value) => value !== undefined))
        delete providers[provider];
      else providers[provider] = { ...connection, models: next.length ? next : undefined };
    },
  );
  return { refreshError };
}

export async function setModelProviderKey(
  { provider, apiKey }: RpcInput<typeof setModelProviderKeyRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof setModelProviderKeyRpc>> {
  const dir = await providerAgentDir(paseo);
  const { providers } = await readModelConfig(path.join(dir, "models.json"));
  if (!Object.hasOwn(providers, provider)) throw new Error("The model provider no longer exists.");

  const file = path.join(dir, "auth.json");
  const lock = `${file}.lock`;
  try {
    await mkdir(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error(
      "Pi is updating provider credentials. Try saving the API key again in a moment.",
    );
  }
  try {
    await writeSettingsFile(
      file,
      async () => {
        const auth = await readSettingsFile(file);
        const previous = Object.hasOwn(auth, provider) ? record.parse(auth[provider]) : undefined;
        if (previous && previous.type !== "api_key") {
          throw new Error(
            "This provider uses a saved sign-in. Sign out of that provider before switching to an API key.",
          );
        }
        return { ...auth, [provider]: { ...previous, type: "api_key", key: apiKey } };
      },
      0o600,
    );
  } finally {
    await rmdir(lock);
  }
  return { refreshError: await refreshPiModels(paseo) };
}
