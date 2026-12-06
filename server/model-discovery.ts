import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";
import type { discoverModelsRpc, DiscoveredModel } from "../shared/contracts";
import { THINKING_LEVELS } from "../shared/workflow";

const pageSchema = z.object({
  data: z.unknown().optional(),
  models: z.unknown().optional(),
  results: z.unknown().optional(),
  items: z.unknown().optional(),
  has_more: z.boolean().optional(),
  last_id: z.string().optional(),
  nextPageToken: z.string().optional(),
});
const entrySchema = z.record(z.string(), z.unknown());
const MAX_BYTES = 5 * 1024 * 1024;

function clean(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function positive(entry: Record<string, unknown>, fields: string[]): number | undefined {
  for (const field of fields) {
    const value = entry[field];
    const number = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
    if (
      typeof number === "number" &&
      Number.isSafeInteger(number) &&
      number > 0 &&
      number <= 2147483647
    )
      return number;
  }
}

function readModel(value: unknown, google: boolean): DiscoveredModel | undefined {
  const parsed = entrySchema.safeParse(value);
  const entry = parsed.success ? parsed.data : {};
  const rawId = clean(value) ?? clean(entry.id) ?? clean(entry.model) ?? clean(entry.name);
  const id = google ? rawId?.replace(/^models\//, "") : rawId;
  if (!id || id.length > 512) return;
  const modalities = entrySchema.safeParse(entry.modalities);
  const input = Array.isArray(entry.input) ? entry.input : modalities.data?.input;
  const reasoning = ["reasoning", "supports_reasoning", "supportsReasoning", "thinking"].some(
    (key) => entry[key] === true,
  );
  const advertised = [entry.supported_efforts, entry.supportedEfforts, entry.reasoning_levels].find(
    Array.isArray,
  );
  const efforts = THINKING_LEVELS.filter((level) => level !== "off");
  let thinkingLevelMap: DiscoveredModel["thinkingLevelMap"];
  if (reasoning && advertised && efforts.some((level) => advertised.includes(level))) {
    thinkingLevelMap = {};
    for (const level of efforts) {
      if (!advertised.includes(level)) thinkingLevelMap[level] = null;
      else if (level === "xhigh" || level === "max") thinkingLevelMap[level] = level;
    }
  }
  return {
    id,
    name: (clean(entry.display_name) ?? clean(entry.displayName) ?? clean(entry.name))?.slice(
      0,
      512,
    ),
    contextWindow: positive(entry, [
      "contextWindow",
      "contextLength",
      "context_length",
      "context_window",
      "max_model_len",
      "max_input_tokens",
      "inputTokenLimit",
    ]),
    maxTokens: positive(entry, [
      "max_output_tokens",
      "maxTokens",
      "maxOutputTokens",
      "max_completion_tokens",
      "outputTokenLimit",
    ]),
    reasoning: reasoning || undefined,
    thinkingLevelMap,
    imageInput: Array.isArray(input) ? input.includes("image") : undefined,
  };
}

async function readPage(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The model endpoint returned an empty response.");
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES)
        throw new Error("The model endpoint returned a response larger than 5 MB.");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    throw new Error("The model endpoint did not return valid JSON.");
  }
}

function resolveSecret(value: string): string {
  const reference = /^\$(?:([A-Za-z_][A-Za-z_0-9]*)|\{([A-Za-z_][A-Za-z_0-9]*)\})$/.exec(value);
  if (!reference) return value;
  const secret = process.env[reference[1] ?? reference[2]];
  if (!secret) throw new Error("A credential environment variable is unset on the Paseo host.");
  return secret;
}

export async function discoverModels(
  input: RpcInput<typeof discoverModelsRpc>,
): Promise<RpcOutput<typeof discoverModelsRpc>> {
  const url = new URL(input.baseUrl);
  const anthropic = input.api === "anthropic-messages";
  const google = input.api === "google-generative-ai";
  let basePath = url.pathname.replace(/\/+$/, "").replace(/\/models$/i, "");
  if ((anthropic || google) && !/\/v\d+(?:\.\d+)?(?:beta\d*)?$/i.test(basePath)) {
    basePath += anthropic ? "/v1" : "/v1beta";
  }
  const baseUrl = new URL(url);
  // Pi's Anthropic transport appends /v1/messages itself.
  baseUrl.pathname = anthropic ? basePath.replace(/\/v1$/, "") || "/" : basePath || "/";
  baseUrl.search = "";
  baseUrl.hash = "";
  url.pathname = `${basePath}/models`;
  url.hash = "";

  const headers = new Headers({ accept: "application/json" });
  for (const { name, value } of input.providerHeaders ?? []) {
    headers.set(name, resolveSecret(value));
  }
  const key = input.apiKey ? resolveSecret(input.apiKey) : "";
  const keyHeader = anthropic ? "x-api-key" : google ? "x-goog-api-key" : "authorization";
  if (key && !headers.has(keyHeader))
    headers.set(keyHeader, anthropic || google ? key : `Bearer ${key}`);
  if (anthropic && !headers.has("anthropic-version"))
    headers.set("anthropic-version", "2023-06-01");

  const models = new Map<string, DiscoveredModel>();
  const cursors = new Set<string>();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    for (let page = 0; page < 100; page++) {
      const response = await fetch(url, { headers, signal: controller.signal, redirect: "error" });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Model endpoint returned HTTP ${response.status}.`);
      }
      const payload = await readPage(response);
      const result = pageSchema.safeParse(payload);
      const data = result.data;
      const collection = Array.isArray(payload)
        ? payload
        : (data?.data ?? data?.models ?? data?.results ?? data?.items);
      const object = entrySchema.safeParse(collection);
      const entries = Array.isArray(collection)
        ? collection
        : object.success
          ? Object.values(object.data)
          : undefined;
      if (!entries) throw new Error("The endpoint did not return a supported model list.");
      for (const entry of entries) {
        const model = readModel(entry, google);
        if (model) models.set(model.id, model);
      }
      if (models.size > 20000)
        throw new Error("The model endpoint returned more than 20,000 models.");
      const cursor = google ? data?.nextPageToken : data?.has_more ? data.last_id : undefined;
      if (!cursor) {
        if (data?.has_more) throw new Error("The model endpoint omitted its next-page cursor.");
        return {
          models: [...models.values()].sort((left, right) =>
            (left.name ?? left.id).localeCompare(right.name ?? right.id),
          ),
          baseUrl: baseUrl.toString().replace(/\/$/, ""),
        };
      }
      if (cursors.has(cursor)) throw new Error("The model endpoint repeated its next-page cursor.");
      cursors.add(cursor);
      url.searchParams.set(google ? "pageToken" : anthropic ? "after_id" : "after", cursor);
    }
    throw new Error("The model endpoint exceeded 100 pages.");
  } finally {
    clearTimeout(timeout);
  }
}
