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
