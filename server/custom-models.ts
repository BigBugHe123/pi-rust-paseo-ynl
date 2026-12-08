import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";
import {
  catalogModelDetailsRpc,
  customModelDetailsRpc,
  type editCatalogModelRpc,
  discoverModelsRpc,
  type discoverConfiguredModelRpc,
  CUSTOM_MODEL_DEFAULT_CONTEXT,
  CUSTOM_MODEL_DEFAULT_MAX_TOKENS,
  MODEL_COST_FIELDS,
  type addCustomModelRpc,
  type configuredModelsRpc,
  type importModelsRpc,
  type editCustomModelRpc,
  type removeModelProviderRpc,
  type setModelProviderKeyRpc,
} from "../shared/contracts";
import { THINKING_LEVELS } from "../shared/workflow";
import { refreshPiModels } from "./default-tools";
import { readText, withPiConfigLock } from "./fsutil";
import { listModels } from "./manage";
import { parseConfigObject, readSettingsFile, writeJsonFile } from "./pi-config";
import type { PaseoApi } from "./paseo";
import { agentDir, piEnv } from "./pi";
import { discoverModels } from "./model-discovery";
import { providerLoginCommand, providerLoginExtension } from "./provider-login-extension";
import { requestPiExtension, withPiExtension } from "./rpc";

const record = z.record(z.string(), z.unknown());

const providersSchema = z.record(
  z.string(),
  z
    .object({
      baseUrl: z.string().nullish(),
      api: z.string().nullish(),
      apiKey: z.string().nullish(),
      headers: z.record(z.string(), z.string()).nullish(),
      models: z.array(z.object({ id: z.string() }).passthrough()).nullish(),
    })
    .passthrough(),
);

type Providers = z.infer<typeof providersSchema>;
type ProviderConnection = RpcInput<typeof discoverModelsRpc> & { provider: string };
type ModelHeaders = RpcInput<typeof addCustomModelRpc>["headers"];

function modelConfigFile(): string {
  return path.join(agentDir(), "models.json");
}

async function readModelConfig(file: string) {
  const text = await readText(file);
  // Pi accepts line and block comments in models.json.
  const json = text?.replace(/"(?:[^"\\]|\\[\s\S])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (token) =>
    token.startsWith("/") ? "" : token,
  ) ?? null;
  const config = parseConfigObject(file, json);
  return { config, providers: providersSchema.default({}).parse(config.providers) };
}

async function updateModelConfig(
  file: string,
  paseo: PaseoApi,
  update: (providers: Providers) => void | false,
  keyProvider?: string,
) {
  let written: boolean;
  if (keyProvider) {
    written = await updateSavedConnection(path.dirname(file), keyProvider, (providers, stored) => {
      assertApiKeyConnection(stored);
      return update(providers) !== false;
    });
  } else {
    written = await writeJsonFile(file, async () => {
      const { config, providers } = await readModelConfig(file);
      return update(providers) === false ? undefined : { ...config, providers };
    }, { mode: 0o600 });
  }
  return { path: file, refreshError: written ? await refreshPiModels(paseo) : undefined };
}

function updateProviderConnection(existing: Providers[string] | undefined, input: ProviderConnection): Providers[string] {
  if (
    (existing?.baseUrl && existing.baseUrl.replace(/\/$/, "") !== input.baseUrl.replace(/\/$/, "")) ||
    (existing?.api && existing.api !== input.api) ||
    (input.apiKey && existing?.apiKey && existing.apiKey !== input.apiKey)
  ) {
    throw new Error(
      `Provider ${input.provider} has different connection settings. Use its existing settings or enter a new provider ID.`,
    );
  }
  return {
    ...existing,
    apiKey: input.apiKey || existing?.apiKey,
    headers: mergeHeaders(existing?.headers, input.providerHeaders),
  };
}

function mergeHeaders(existing: Record<string, string> | null | undefined, headers: ModelHeaders) {
  if (!headers?.length) return existing;
  const updates = new Map(headers.map(({ name, value }) => [name.toLowerCase(), { name, value }]));
  const previous = Object.entries(existing ?? {}).filter(
    ([name]) => !updates.has(name.toLowerCase()),
  );
  return Object.fromEntries([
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
  return updateModelConfig(modelConfigFile(), paseo, (providers) => {
    const existing = Object.hasOwn(providers, input.provider)
      ? providers[input.provider]
      : undefined;
    if (existing?.models?.some((model) => model.id === input.id)) {
      throw new Error(`Model ${input.provider}/${input.id} already exists.`);
    }
    const provider = updateProviderConnection(existing, input);
    providers[input.provider] = {
      ...provider,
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
          api: input.modelApi ?? (provider.api ? undefined : input.api),
          baseUrl: input.modelBaseUrl ?? (provider.baseUrl ? undefined : input.baseUrl),
          thinkingLevelMap: input.thinkingLevelMap,
        },
      ],
    };
  }, input.apiKey ? input.provider : undefined);
}

export async function importModels(
  input: RpcInput<typeof importModelsRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof importModelsRpc>> {
  const file = modelConfigFile();
  const catalog = await listModels();
  const registered = new Set(
    catalog.filter((model) => model.provider === input.provider).map(({ id }) => id),
  );
  let added = 0;
  const result = await updateModelConfig(file, paseo, (providers) => {
    const existing = Object.hasOwn(providers, input.provider)
      ? providers[input.provider]
      : undefined;
    const provider = updateProviderConnection(existing, input);
    const models = [...(provider.models ?? [])];
    for (const { id } of models) registered.add(id);
    for (const model of input.models) {
      if (registered.has(model.id)) continue;
      registered.add(model.id);
      const contextWindow = model.contextWindow ?? CUSTOM_MODEL_DEFAULT_CONTEXT;
      const maxTokens = Math.min(model.maxTokens ?? CUSTOM_MODEL_DEFAULT_MAX_TOKENS, contextWindow);
      models.push({
        id: model.id,
        name: model.name || model.id,
        baseUrl: provider.baseUrl ? undefined : input.baseUrl,
        api: provider.api ? undefined : input.api,
        contextWindow: model.contextWindow,
        maxTokens:
          model.maxTokens !== undefined || maxTokens !== CUSTOM_MODEL_DEFAULT_MAX_TOKENS
            ? maxTokens
            : undefined,
        reasoning: model.reasoning,
        thinkingLevelMap: model.thinkingLevelMap,
        input: model.imageInput === undefined ? undefined : model.imageInput ? ["text", "image"] : ["text"],
      });
      added++;
    }
    if (
      !added &&
      provider.apiKey === existing?.apiKey &&
      JSON.stringify(provider.headers) === JSON.stringify(existing?.headers)
    ) {
      return false;
    }
    providers[input.provider] = {
      ...provider,
      models: models.length ? models : undefined,
    };
  }, input.apiKey ? input.provider : undefined);
  return { ...result, added };
}

export async function configuredModels(
  _input: RpcInput<typeof configuredModelsRpc>,
): Promise<RpcOutput<typeof configuredModelsRpc>> {
  const directory = agentDir();
  const { providers } = await readModelConfig(modelConfigFile());
  const credentials = await readSettingsFile(path.join(directory, "auth.json"));
  const connectionEntries = Object.entries(providers)
    .filter(([, entry]) => Object.keys(entry).some((key) => key !== "modelOverrides"));
  const apiKeyProviders = new Set(Object.entries(credentials)
    .filter(([, entry]) => record.safeParse(entry).data?.type === "api_key")
    .map(([id]) => id));
  const connections = [...new Set([...connectionEntries.map(([id]) => id), ...apiKeyProviders])];
  return {
    connections,
    keyConnections: connections.filter((id) => !Object.hasOwn(credentials, id) || apiKeyProviders.has(id)),
    models: Object.entries(providers).flatMap(([provider, entry]) =>
      (entry.models ?? []).map((model) => ({
        provider,
        id: model.id,
        name: typeof model.name === "string" ? model.name : model.id,
      })),
    ),
  };
}

function visibleBaseUrl(value?: string | null): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    url.search = url.hash = url.username = url.password = "";
    if (url.protocol === "http:" || url.protocol === "https:") return url.href;
  } catch {
    return undefined;
  }
}

export async function discoverConfiguredModel(
  { provider, id }: RpcInput<typeof discoverConfiguredModelRpc>,
): Promise<RpcOutput<typeof discoverConfiguredModelRpc>> {
  const directory = agentDir();
  const { providers } = await readModelConfig(modelConfigFile());
  const connection = Object.hasOwn(providers, provider) ? providers[provider] : undefined;
  const model = connection?.models?.find((entry) => entry.id === id);
  if (!connection || !model) throw new Error("The custom model no longer exists.");
  const credentials = await readSettingsFile(path.join(directory, "auth.json"));
  const stored = Object.hasOwn(credentials, provider) ? record.parse(credentials[provider]) : undefined;
  if (stored && stored.type !== "api_key") {
    throw new Error("Model discovery requires an API-key connection.");
  }
  const overrides = record.safeParse(connection.modelOverrides).data;
  const modelOverride = record.safeParse(overrides?.[id]).data;
  const headers = { ...connection.headers, ...record.safeParse(modelOverride?.headers).data, ...record.safeParse(model.headers).data };
  const parsed = discoverModelsRpc.input.safeParse({
    api: model.api ?? connection.api,
    baseUrl: model.baseUrl ?? connection.baseUrl,
    apiKey: stored && typeof stored.key === "string"
      ? stored.key.replace(/^!|\$/g, (character) => "$" + character)
      : stored ? undefined : connection.apiKey ?? undefined,
    providerHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
  });
  if (!parsed.success) throw new Error("The saved connection cannot be used to discover this model.");
  const credentialEnv = z.record(z.string(), z.string()).nullish().parse(stored?.env);
  const found = (await discoverModels(parsed.data, { ...piEnv(), ...credentialEnv })).models.find((entry) => entry.id === id);
  if (!found) throw new Error("The model endpoint did not list this model.");
  return found;
}

const catalogOverrideKeys = ["contextWindow", "maxTokens", "reasoning", "input"] as const;

async function readCatalogModel(target: RpcInput<typeof catalogModelDetailsRpc>) {
  const shape = catalogModelDetailsRpc.output.shape;
  const schema = z.object({
    contextWindow: shape.contextWindow,
    maxTokens: shape.maxTokens,
    reasoning: shape.reasoning,
    input: z.array(z.string()),
  });
  return withPiExtension(providerLoginCommand, providerLoginExtension, async (rpc) =>
    schema.parse(await requestPiExtension(rpc, providerLoginCommand, { type: "model-details", ...target })),
  );
}

function readOverride(connection: Providers[string] | undefined, id: string) {
  if (connection?.models?.some((model) => model.id === id)) {
    throw new Error("Edit this model through its custom model settings.");
  }
  const overrides = record.optional().parse(connection?.modelOverrides) ?? {};
  const override = Object.hasOwn(overrides, id) ? record.parse(overrides[id]) : {};
  return { overrides, override };
}

export async function catalogModelDetails(
  target: RpcInput<typeof catalogModelDetailsRpc>,
): Promise<RpcOutput<typeof catalogModelDetailsRpc>> {
  const { providers } = await readModelConfig(modelConfigFile());
  const provider = Object.hasOwn(providers, target.provider) ? providers[target.provider] : undefined;
  const { override } = readOverride(provider, target.id);
  const { input, ...model } = await readCatalogModel(target);
  return {
    ...model,
    imageInput: input.includes("image"),
    overridden: catalogOverrideKeys.some((key) => Object.hasOwn(override, key)),
  };
}

export async function editCatalogModel(
  { provider, id, changes }: RpcInput<typeof editCatalogModelRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof editCatalogModelRpc>> {
  if (changes && Object.values(changes).every((value) => value === undefined)) return {};
  const model = changes ? await readCatalogModel({ provider, id }) : undefined;
  const { refreshError } = await updateModelConfig(modelConfigFile(), paseo, (providers) => {
    const entry = Object.hasOwn(providers, provider) ? providers[provider] : undefined;
    const { overrides, override } = readOverride(entry, id);
    if (changes && model) {
      const { imageInput, ...fields } = changes;
      const next = {
        ...override,
        ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
      };
      const context = next.contextWindow ?? model.contextWindow;
      const output = next.maxTokens ?? model.maxTokens;
      if ((fields.contextWindow !== undefined || fields.maxTokens !== undefined) &&
          typeof context === "number" && typeof output === "number" && output > context) {
        throw new Error("Maximum output cannot exceed the context window.");
      }
      if (imageInput !== undefined) {
        const input = Array.isArray(override.input) ? override.input : model.input;
        const modalities = imageInput ? [...new Set([...input, "image"])] :
          input.filter((value) => value !== "image");
        next.input = modalities.length ? modalities : ["text"];
      }
      providers[provider] = { ...entry, modelOverrides: { ...overrides, [id]: next } };
      return;
    }

    if (!entry || !catalogOverrideKeys.some((key) => Object.hasOwn(override, key))) return false;
    for (const key of catalogOverrideKeys) delete override[key];
    if (Object.keys(override).length) overrides[id] = override;
    else delete overrides[id];
    if (Object.keys(overrides).length) entry.modelOverrides = overrides;
    else delete entry.modelOverrides;
    if (!Object.keys(entry).length) delete providers[provider];
  });
  return { refreshError };
}

export async function customModelDetails(
  { provider, id }: RpcInput<typeof customModelDetailsRpc>,
): Promise<RpcOutput<typeof customModelDetailsRpc>> {
  const { providers } = await readModelConfig(modelConfigFile());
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
    inheritedApi: connection.api ?? undefined,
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
  changes: RpcInput<typeof editCustomModelRpc>["changes"],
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
  if (headers?.length) next.headers = mergeHeaders(z.record(z.string(), z.string()).nullish().parse(model.headers), headers);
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

export async function editCustomModel(
  { provider, id, changes }: RpcInput<typeof editCustomModelRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof editCustomModelRpc>> {
  const file = modelConfigFile();
  const { refreshError } = await updateModelConfig(
    file,
    paseo,
    (providers) => {
      const entry = Object.hasOwn(providers, provider) ? providers[provider] : undefined;
      const models = entry?.models;
      if (!entry || !models?.some((model) => model.id === id)) {
        throw new Error("The custom model no longer exists.");
      }
      entry.models = models.map((model) => model.id === id ? editModel(entry, model, changes) : model);
    },
  );
  return { refreshError };
}

async function updateSavedConnection(
  directory: string,
  provider: string,
  change: (providers: Providers, stored: Record<string, unknown> | undefined) => boolean,
): Promise<boolean> {
  const file = path.join(directory, "models.json");
  const authFile = path.join(directory, "auth.json");
  return withPiConfigLock(authFile, async () => {
    let previousAuth: Record<string, unknown> | undefined;
    try {
      const updated = await writeJsonFile(file, async () => {
        const { config, providers } = await readModelConfig(file);
        const auth = await readSettingsFile(authFile);
        const stored = Object.hasOwn(auth, provider) ? record.parse(auth[provider]) : undefined;
        const writeModels = change(providers, stored);
        if (stored?.type === "api_key") {
          const remaining = { ...auth };
          delete remaining[provider];
          await writeJsonFile(authFile, () => remaining, { mode: 0o600 });
          previousAuth = auth;
        }
        return writeModels ? { ...config, providers } : undefined;
      }, { mode: 0o600 });
      return updated || previousAuth !== undefined;
    } catch (error) {
      if (previousAuth) {
        const auth = previousAuth;
        await writeJsonFile(authFile, () => auth, { mode: 0o600 });
      }
      throw error;
    }
  });
}

function assertApiKeyConnection(stored: Record<string, unknown> | undefined): void {
  if (stored && stored.type !== "api_key") {
    throw new Error("This provider uses a saved sign-in. Sign out in Pi before switching to an API key.");
  }
}

export async function removeModelProvider(
  { provider }: RpcInput<typeof removeModelProviderRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof removeModelProviderRpc>> {
  const directory = agentDir();
  await updateSavedConnection(directory, provider, (providers, stored) => {
    const configured = Object.hasOwn(providers, provider);
    if (!configured && stored?.type !== "api_key") throw new Error("This provider has no saved connection to remove.");
    delete providers[provider];
    return configured;
  });
  return { refreshError: await refreshPiModels(paseo) };
}

export async function setModelProviderKey(
  { provider, apiKey }: RpcInput<typeof setModelProviderKeyRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof setModelProviderKeyRpc>> {
  const directory = agentDir();
  await updateSavedConnection(directory, provider, (providers, stored) => {
    const entry = Object.hasOwn(providers, provider) ? providers[provider] : undefined;
    if (!entry && stored?.type !== "api_key") throw new Error("The model provider no longer exists.");
    assertApiKeyConnection(stored);
    providers[provider] = { ...entry, apiKey };
    return true;
  });
  return { refreshError: await refreshPiModels(paseo) };
}
