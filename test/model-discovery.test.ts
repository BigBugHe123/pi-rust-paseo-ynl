import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { discoverModels } from "../server/model-discovery";
import { discoverModelsRpc } from "../shared/contracts";

test("discovery uses the protocol's key and follows pagination while deduplicating models", async () => {
  const requests: { url?: string; key?: string | string[]; gateway?: string | string[] }[] = [];
  const server = createServer((request, response) => {
    requests.push({
      url: request.url,
      key: request.headers["x-goog-api-key"],
      gateway: request.headers["x-gateway"],
    });
    response.setHeader("Content-Type", "application/json");
    response.end(
      JSON.stringify(
        requests.length === 1
          ? {
              models: [{ name: "models/first", displayName: "First", inputTokenLimit: 10000 }],
              nextPageToken: "continue",
            }
          : {
              results: {
                duplicate: { name: "models/first", displayName: "First", inputTokenLimit: 10000 },
                second: {
                  name: "models/second",
                  max_completion_tokens: 4096,
                  supportsReasoning: true,
                  supported_efforts: ["medium", "xhigh"],
                },
              },
            },
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseUrl = `http://127.0.0.1:${address.port}/v1beta`;
    const result = await discoverModels(
      discoverModelsRpc.input.parse({
        baseUrl: `${baseUrl}/models`,
        api: "google-generative-ai",
        apiKey: "test-key",
        providerHeaders: [{ name: "X-Gateway", value: "mock" }],
      }),
    );
    assert.equal(result.baseUrl, baseUrl);
    assert.deepEqual(
      result.models.map(({ id }) => id),
      ["first", "second"],
    );
    assert.equal(result.models[0].contextWindow, 10000);
    assert.equal(result.models[1].maxTokens, 4096);
    assert.deepEqual(result.models[1].thinkingLevelMap, {
      minimal: null,
      low: null,
      high: null,
      xhigh: "xhigh",
      max: null,
    });
    assert.deepEqual(requests, [
      { url: "/v1beta/models", key: "test-key", gateway: "mock" },
      { url: "/v1beta/models?pageToken=continue", key: "test-key", gateway: "mock" },
    ]);
  } finally {
    server.close();
  }
  assert.equal(
    discoverModelsRpc.input.safeParse({ baseUrl: "invalid", api: "openai-completions" }).success,
    false,
  );
});

test("discovery maps advertised capabilities and preserves unreported values", async () => {
  const server = createServer((_request, response) => {
    response.end(JSON.stringify({ data: [
      { id: "deepseek-flash", input_modalities: ["text", "image"], effort: { supported_levels: ["low", "high", "max"] }, max_output_tokens: 393216 },
      { id: "deepseek-v4-pro", input_modalities: ["text"], effort: { supported_levels: ["high"] } },
      { id: "router-model", architecture: { input_modalities: ["text", "image"] }, supported_parameters: ["reasoning"], top_provider: { max_completion_tokens: 32000 } },
      { id: "claude", capabilities: { image_input: { supported: true }, thinking: { supported: true }, effort: { supported: true, high: { supported: true } } }, max_tokens: 64000 },
      { id: "gemini", thinking: false },
      { id: "opaque" },
    ] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const { models } = await discoverModels({
      baseUrl: `http://127.0.0.1:${address.port}`,
      api: "openai-completions",
    });
    const byId = Object.fromEntries(models.map((model) => [model.id, model]));
    assert.equal(byId["deepseek-flash"].reasoning, true);
    assert.equal(byId["deepseek-flash"].imageInput, true);
    assert.equal(byId["deepseek-flash"].thinkingLevelMap?.max, "max");
    assert.equal(byId["deepseek-v4-pro"].reasoning, true);
    assert.equal(byId["deepseek-v4-pro"].imageInput, false);
    assert.equal(byId["router-model"].imageInput, true);
    assert.equal(byId["router-model"].reasoning, true);
    assert.equal(byId["router-model"].maxTokens, 32000);
    assert.equal(byId.claude.reasoning, true);
    assert.equal(byId.claude.imageInput, true);
    assert.equal(byId.claude.maxTokens, 64000);
    assert.equal(byId.gemini.reasoning, false);
    assert.equal(byId.opaque.reasoning, undefined);
    assert.equal(byId.opaque.imageInput, undefined);
  } finally {
    server.close();
  }
});
