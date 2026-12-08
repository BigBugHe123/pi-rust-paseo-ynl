// Sign-in checks and stats through a fake pi: the arguments pi gets and how its answers parse.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { addCustomModelRpc, importModelsRpc, authCheckRpc, extensionsListRpc, removeModelProviderRpc, statsRpc } from "../shared/contracts";
import { authCheck, authCheckArgs, listExtensions, models as listPluginModels, readSettings, stats } from "../server/manage";
import { addCustomModel, configuredModels, customModelDetails, editCustomModel, importModels, removeModelProvider, setModelProviderKey } from "../server/custom-models";
import { readDefaultTools, writeDefaultTools } from "../server/default-tools";
import type { PaseoApi } from "../server/paseo";
import { setPiExecutable, withPiProvider } from "../server/pi";

const root = mkdtempSync(path.join(tmpdir(), "pi-rust-manage-"));
const agentDir = path.join(root, "agent");
const fakePi = path.join(root, "pi");
const calls = path.join(root, "calls.log");
const extensionList = path.join(root, "extensions.out");
const packageList = path.join(root, "packages.out");

// Logs its arguments, answers `auth check` as pi 0.12.33 does, and echoes `stats` arguments.
const FAKE_PI = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--provider-launch") {
  args.shift();
  if (process.env.TEST_PI_PROVIDER !== "configured") process.exit(40);
}
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const answer = (code, value) => { process.stdout.write(JSON.stringify(value) + "\\n"); process.exit(code); };
if (args[0] === "extensions" && args[1] === "list" || args[0] === "list") {
  process.stdout.write(fs.readFileSync(args[0] === "list" ? ${JSON.stringify(packageList)} : ${JSON.stringify(extensionList)}));
  process.exit(0);
}
if (args[0] === "stats") answer(0, { argv: args });
if (args[0] === "--list-models") {
  const directory = require("node:path").basename(process.env.PI_CODING_AGENT_DIR);
  if (directory === "batch-models") process.stdout.write("gateway builtin 100k 5k no no\\n");
  if (directory === "remove-existing-models") process.stdout.write("deepseek first 100k 5k no no\\ndeepseek last 100k 5k no no\\nopenai gpt 100k 5k no no\\nxai grok 100k 5k no no\\n");
  process.exit(0);
}
const provider = flag("--provider");
if (provider === "anthropic") answer(0, { status: "ready", provider, authType: "oauth" });
if (provider === "groq") answer(1, { status: "not_ready", provider, reason: "credentials_not_configured" });
if (provider === "broken") { process.stderr.write("Error: models.json is not readable\\n"); process.exit(2); }
answer(2, { status: "invalid", provider: flag("--model"), reason: "invalid_state" });
`;

before(() => {
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(fakePi, FAKE_PI);
  chmodSync(fakePi, 0o755);
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.PI_COMMAND = fakePi;
});

test("editing the Pi executable preserves launch arguments and rejects a missing file", async () => {
  const patches: unknown[] = [];
  const config = {
    providers: { pi: { command: ["/old/pi", "--provider-launch"], env: { PI_CODING_AGENT_DIR: agentDir } } },
    envOverrides: { PI_COMMAND: "default-pi" },
  };
  const paseo = {
    config: { get: async () => ({ config }), patch: async (patch: unknown) => patches.push(patch) },
  } as unknown as PaseoApi;
  await withPiProvider(paseo, async () => {
    await assert.rejects(setPiExecutable(path.join(root, "missing"), paseo), /not executable/);
    assert.deepEqual(await setPiExecutable(fakePi, paseo), { command: fakePi, changed: true });
    assert.deepEqual(await setPiExecutable("", paseo), { command: "default-pi", changed: true });
  });
  assert.deepEqual(patches, [
    { providers: { pi: { command: [fakePi, "--provider-launch"] } } },
    { providers: { pi: { command: ["default-pi", "--provider-launch"] } } },
  ]);
});

test("auth checks pass the provider and model read-only, never asking for credentials", () => {
  assert.deepEqual(authCheckArgs({ provider: "anthropic", model: null }), ["auth", "check", "--provider", "anthropic", "--json", "--no-refresh"]);
  assert.deepEqual(authCheckArgs({ provider: "anthropic", model: "claude-opus-5-5" }), [
    "auth",
    "check",
    "--provider",
    "anthropic",
    "--model",
    "claude-opus-5-5",
    "--json",
    "--no-refresh",
  ]);
  assert.deepEqual(authCheckArgs({ provider: null, model: "openai/gpt-6" }), ["auth", "check", "--model", "openai/gpt-6", "--json", "--no-refresh"]);
  assert.equal(authCheckRpc.input.safeParse({ targets: [{ provider: "--credentials", model: null }] }).success, false);
  assert.equal(authCheckRpc.input.safeParse({ targets: [{ provider: null, model: null }] }).success, false);
});

test("auth check answers parse with every exit code, in the order of the targets", async () => {
  const paseo = {
    config: { get: async () => ({ config: { providers: { pi: { command: [fakePi], env: { PI_CODING_AGENT_DIR: agentDir } } } } }) },
  } as unknown as PaseoApi;
  const { results } = await withPiProvider(paseo, () => authCheck({
    targets: [
      { provider: "anthropic", model: null },
      { provider: "groq", model: null },
      { provider: null, model: "claude-x" },
      { provider: "broken", model: null },
    ],
  }));
  assert.deepEqual(results, [
    { status: "ready", provider: "anthropic", authType: "oauth", reason: null, error: null },
    { status: "not_ready", provider: "groq", authType: null, reason: "credentials_not_configured", error: null },
    { status: "invalid", provider: "claude-x", authType: null, reason: "invalid_state", error: null },
    { status: "failed", provider: "broken", authType: null, reason: null, error: "models.json is not readable" },
  ]);
  const logged = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]);
  assert.ok(logged.every((args) => !args.includes("--credentials") && args[1] === "check"));
});

test("stats pass --all and --since, and the RPC rejects a malformed period", async () => {
  const { report } = await stats({ all: true, since: "7d" });
  assert.deepEqual(report?.argv, ["stats", "--json", "--all", "--since", "7d"]);
  assert.deepEqual((await stats({ all: false })).report?.argv, ["stats", "--json"]);
  assert.equal(statsRpc.input.safeParse({ all: true, since: "7 days" }).success, false);
  assert.equal(statsRpc.input.safeParse({ all: true, since: "--all" }).success, false);
});

test("installed extensions expose their package descriptions in both scopes", async () => {
  const installed = path.join(agentDir, "extensions");
  const project = path.join(root, "project");
  const library = path.join(installed, "lens", "bin", "pi_ext_lens.dylib");
  const executable = path.join(installed, "workflows", "package.json");
  const malformed = path.join(installed, "custom", "index.js");
  const native = "native:@pi-rust-extensions/todo/todo";
  const globalPackage = path.join(agentDir, "marketplace", "packages", "todo");
  const projectPackage = path.join(project, ".pi", "packages", "todo");
  for (const [directory, text] of [
    [path.dirname(path.dirname(library)), '\uFEFF{"description":"  保存后检查代码。  "}'],
    [path.dirname(executable), '{"description":"编排和执行工作流。"}'],
    [path.dirname(malformed), "{invalid"],
    [globalPackage, '{"description":"Global tasks."}'],
    [projectPackage, '{"description":"Workspace tasks."}'],
  ]) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, "package.json"), text);
  }
  writeFileSync(extensionList, [`[ ] ${library}  (auto)`, `[x] ${executable}  (auto)`, `[x] ${malformed}  (auto)`, `[x] ${native}  (marketplace:todo)`].join("\n"));
  writeFileSync(packageList, ["User packages:", "  marketplace:todo", `    ${globalPackage}`, "Project packages:", "  marketplace:todo", `    ${projectPackage}`].join("\n"));

  const result = extensionsListRpc.output.parse(await listExtensions({ scope: "global" }));
  assert.deepEqual(result.extensions.map(({ reference, name, description, enabled }) => [reference, name, description, enabled]), [
    [library, "lens", "保存后检查代码。", false],
    [executable, "workflows", "编排和执行工作流。", true],
    [malformed, "index", undefined, true],
    [native, "todo", "Global tasks.", true],
  ]);
  const local = await listExtensions({ scope: "project", cwd: project });
  assert.equal(local.extensions.find(({ reference }) => reference === native)?.description, "Workspace tasks.");
});

test("editing Pi defaults resolves modifiers and preserves other tools and settings", async () => {
  const file = path.join(agentDir, "settings.json");
  const refreshes: unknown[] = [];
  const paseo = {
    config: { get: async () => ({ config: { providers: { pi: { env: { PI_CODING_AGENT_DIR: agentDir } } } } }) },
    providers: { refresh: async (options: unknown) => {
      refreshes.push(options);
      return { acknowledged: true };
    } },
  } as unknown as PaseoApi;
  writeFileSync(file, "{}");
  const builtIn = await withPiProvider(paseo, () => readDefaultTools({}));
  assert.equal(builtIn.configured, false);
  assert.equal(builtIn.thinking, null);
  assert.deepEqual(builtIn.selected, ["read", "bash", "edit", "write"]);
  writeFileSync(file, JSON.stringify({
    defaultModel: "existing-model",
    defaultTools: ["-bash", "+grep", "+custom_tool"],
  }));
  const defaults = await withPiProvider(paseo, () => readDefaultTools({}));
  assert.equal(defaults.path, file);
  assert.deepEqual(defaults.selected, ["read", "edit", "write", "grep"]);

  await Promise.all([
    withPiProvider(paseo, () => writeDefaultTools({ path: file, selected: ["bash", "find"] }, paseo)),
    withPiProvider(paseo, () => writeDefaultTools({ path: file, thinking: "high" }, paseo)),
  ]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    defaultModel: "existing-model",
    defaultThinkingLevel: "high",
    defaultTools: ["bash", "find", "custom_tool"],
  });
  assert.deepEqual((await withPiProvider(paseo, () => readDefaultTools({}))).selected, ["bash", "find"]);

  await withPiProvider(paseo, () => writeDefaultTools({ path: file, model: { provider: "fixture", id: "chosen" } }, paseo));
  const preferences = await withPiProvider(paseo, () => readDefaultTools({}));
  assert.equal(preferences.thinking, "high");
  assert.deepEqual(preferences.model, { provider: "fixture", id: "chosen" });
  assert.deepEqual(preferences.selected, ["bash", "find"]);
  assert.deepEqual(refreshes, [{ providers: ["pi"] }, { providers: ["pi"] }]);

  await withPiProvider(paseo, () => writeDefaultTools({ path: file, thinking: "off" }, paseo));
  assert.equal((await withPiProvider(paseo, () => readDefaultTools({}))).thinking, "off");
  await withPiProvider(paseo, () => writeDefaultTools({ path: file, thinking: null }, paseo));
  assert.equal((await withPiProvider(paseo, () => readDefaultTools({}))).thinking, null);
  assert.equal(Object.hasOwn(JSON.parse(readFileSync(file, "utf8")), "defaultThinkingLevel"), false);
  assert.equal(refreshes.length, 4);

  await withPiProvider(paseo, () => writeDefaultTools({ path: file, selected: [] }, paseo));
  assert.deepEqual((await withPiProvider(paseo, () => readDefaultTools({}))).selected, []);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).defaultTools, ["custom_tool"]);
});

test("adding a custom model completes partial pricing, preserves provider settings, and rejects duplicates", async () => {
  const dir = path.join(root, "custom-models");
  mkdirSync(dir);
  const file = path.join(dir, "models.json");
  const provider = { baseUrl: "https://example.test/v1", api: "openai-completions", apiKey: "$TEST_KEY", headers: { "X-Test": "keep" } };
  writeFileSync(file, JSON.stringify({ providers: { custom: provider, other: { baseUrl: "https://other.test" } } }));
  let refreshed = 0;
  const paseo = {
    config: { get: async () => ({ config: { providers: { pi: { env: { PI_CODING_AGENT_DIR: dir } } } } }) },
    providers: { refresh: async () => { refreshed++; return { acknowledged: true }; } },
  } as unknown as PaseoApi;
  const input = addCustomModelRpc.input.parse({
    provider: "custom", baseUrl: provider.baseUrl, api: provider.api, id: "demo", name: "",
    contextWindow: 32768, maxTokens: 4096, reasoning: false, imageInput: true, cost: { input: 1.25 },
  });
  const results = await Promise.allSettled([withPiProvider(paseo, () => addCustomModel(input, paseo)), withPiProvider(paseo, () => addCustomModel(input, paseo))]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(refreshed, 1);
  const { providers } = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(providers.other, { baseUrl: "https://other.test" });
  const { models, ...connection } = providers.custom;
  assert.deepEqual(connection, provider);
  assert.equal(models.length, 1);
  assert.equal(models[0].name, "demo");
  assert.deepEqual(models[0].input, ["text", "image"]);
  assert.deepEqual(models[0].cost, { input: 1.25, output: 0 });
  await assert.rejects(withPiProvider(paseo, () => addCustomModel({ ...input, id: "second", baseUrl: "https://different.test" }, paseo)), /different connection settings/);
});

test("batch import preserves configured models and saves one key for the entire provider", async () => {
  const dir = path.join(root, "batch-models");
  mkdirSync(dir);
  const file = path.join(dir, "models.json");
  const configured = { id: "existing", name: "Keep this name" };
  writeFileSync(file, JSON.stringify({ providers: { gateway: { models: [configured], headers: { "X-Keep": "existing" } } } }));
  let refreshed = 0;
  const paseo = {
    config: { get: async () => ({ config: { providers: { pi: { command: [fakePi, "--provider-launch"], env: { PI_CODING_AGENT_DIR: dir, TEST_PI_PROVIDER: "configured" } } } } }) },
    providers: { refresh: async () => { refreshed++; return { acknowledged: true }; } },
  } as unknown as PaseoApi;
  const input = importModelsRpc.input.parse({
    provider: "gateway", baseUrl: "https://example.test/v1", api: "openai-completions", apiKey: "$GATEWAY_KEY",
    providerHeaders: [{ name: "X-Gateway", value: "$GATEWAY_HEADER" }],
    models: [
      { id: "existing", name: "Remote name" },
      { id: "builtin" },
      { id: "new", contextWindow: 2048 },
      { id: "new" },
      { id: "vision", contextWindow: 32768, maxTokens: 4096, reasoning: true, imageInput: true },
    ],
  });
  assert.equal((await withPiProvider(paseo, () => importModels(input, paseo))).added, 2);
  assert.equal((await withPiProvider(paseo, () => importModels(input, paseo))).added, 0);
  assert.equal(refreshed, 1);
  const { providers } = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(providers.gateway.apiKey, "$GATEWAY_KEY");
  assert.deepEqual(providers.gateway.headers, { "X-Keep": "existing", "X-Gateway": "$GATEWAY_HEADER" });
  assert.deepEqual(providers.gateway.models, [configured, {
    id: "new", name: "new", baseUrl: input.baseUrl, api: input.api, contextWindow: 2048, maxTokens: 2048,
  }, {
    id: "vision", name: "vision", baseUrl: input.baseUrl, api: input.api,
    contextWindow: 32768, maxTokens: 4096, reasoning: true, input: ["text", "image"],
  }]);
});

test("editing one custom model preserves its connection, secrets, and sibling models", async () => {
  const dir = path.join(root, "manage-models");
  mkdirSync(dir);
  const file = path.join(dir, "models.json");
  const connection = { baseUrl: "https://example.test/v1", api: "openai-completions", apiKey: "$TEST_KEY", headers: { Authorization: "$TEST_HEADER" } };
  const models = [{ id: "first", contextWindow: 8192, headers: { "X-Secret": "$SECRET" }, compat: { supportsDeveloperRole: false } }, { id: "second", name: "Second" }];
  writeFileSync(file, JSON.stringify({ providers: { gateway: { ...connection, models } } }));
  const paseo = {
    config: { get: async () => ({ config: { providers: { pi: { env: { PI_CODING_AGENT_DIR: dir } } } } }) },
    providers: { refresh: async () => ({ acknowledged: true }) },
  } as unknown as PaseoApi;
  assert.deepEqual(await withPiProvider(paseo, () => configuredModels({})), { connections: ["gateway"], keyConnections: ["gateway"], models: [
    { provider: "gateway", id: "first", name: "first" },
    { provider: "gateway", id: "second", name: "Second" },
  ] });
  const details = await withPiProvider(paseo, () => customModelDetails({ provider: "gateway", id: "first" }));
  assert.equal(details.contextWindow, 8192);
  assert.equal(details.inheritedBaseUrl, connection.baseUrl);
  assert.equal(details.inheritedApi, connection.api);
  assert.equal(details.baseUrl, undefined);
  assert.equal(Object.hasOwn(details, "headers"), false);
  assert.equal(Object.hasOwn(details, "apiKey"), false);
  await assert.rejects(withPiProvider(paseo, () => editCustomModel({
    provider: "gateway", id: "first", changes: { maxTokens: 9000 },
  }, paseo)), /cannot exceed/);
  await withPiProvider(paseo, () => editCustomModel({
    provider: "gateway", id: "first", changes: { name: "First renamed", maxTokens: 4096, imageInput: true },
  }, paseo));
  const edited = { ...models[0], name: "First renamed", maxTokens: 4096, input: ["text", "image"] };
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).providers.gateway, { ...connection, models: [edited, models[1]] });
});

test("replacing a provider API key saves the Pi config value and preserves other sign-ins", async () => {
  const dir = path.join(root, "model-provider-key");
  mkdirSync(dir);
  const file = path.join(dir, "auth.json");
  const oauth = { type: "oauth", access: "access", refresh: "refresh", expires: 123456 };
  const models = [{ id: "first" }, { id: "second" }];
  writeFileSync(path.join(dir, "models.json"), JSON.stringify({ providers: { gateway: { apiKey: "$CONFIG_KEY", models }, other: { baseUrl: "https://example.test" } } }));
  writeFileSync(file, JSON.stringify({
    gateway: { type: "api_key", key: "old", env: { REGION: "test" } },
    authOnly: { type: "api_key", key: "old" },
    other: oauth,
  }));
  const paseo = {
    config: { get: async () => ({ config: { providers: { pi: { env: { PI_CODING_AGENT_DIR: dir } } } } }) },
    providers: { refresh: async () => ({ acknowledged: true }) },
  } as unknown as PaseoApi;
  assert.deepEqual((await withPiProvider(paseo, () => configuredModels({}))).keyConnections, ["gateway", "authOnly"]);
  await withPiProvider(paseo, () => setModelProviderKey({ provider: "gateway", apiKey: "$NEW_KEY" }, paseo));
  await withPiProvider(paseo, () => setModelProviderKey({ provider: "authOnly", apiKey: "$OTHER_KEY" }, paseo));
  await assert.rejects(withPiProvider(paseo, () => setModelProviderKey({ provider: "other", apiKey: "new" }, paseo)), /saved sign-in/);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { other: oauth });
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, "models.json"), "utf8")).providers, {
    gateway: { apiKey: "$NEW_KEY", models }, other: { baseUrl: "https://example.test" },
    authOnly: { apiKey: "$OTHER_KEY" },
  });
});

test("reads Pi's commented model config without writing and removes only the selected connection", async () => {
  const dir = path.join(root, "remove-existing-models");
  mkdirSync(dir);
  const file = path.join(dir, "models.json");
  const authFile = path.join(dir, "auth.json");
  const oauth = { type: "oauth", access: "access", refresh: "refresh", expires: 123456 };
  const deepseek = { apiKey: "$DEEPSEEK_KEY", models: [{ id: "first" }, { id: "last" }] };
  const config = { $schema: "https://example.test/schema", providers: {
    deepseek, openai: { headers: { "X-Example": "keep /* literal */" } },
  } };
  const original = "\uFEFF/* Pi models */\n" + JSON.stringify(config) + " // end\n";
  writeFileSync(file, original);
  writeFileSync(authFile, JSON.stringify({
    deepseek: { type: "api_key", key: "test" }, openai: oauth,
    xai: { type: "api_key", key: "xai-test" },
  }));
  const paseo = {
    config: { get: async () => ({ config: { providers: { pi: { command: [fakePi], env: { PI_CODING_AGENT_DIR: dir } } } } }) },
    providers: { refresh: async () => ({ acknowledged: true }) },
  } as unknown as PaseoApi;

  assert.deepEqual((await withPiProvider(paseo, () => configuredModels({}))).connections, ["deepseek", "openai", "xai"]);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal(removeModelProviderRpc.input.safeParse({ provider: "deepseek", id: "first" }).success, false);

  const lock = authFile + ".lock";
  mkdirSync(lock);
  await assert.rejects(withPiProvider(paseo, () => removeModelProvider({ provider: "deepseek" }, paseo)), /updating auth.json/);
  assert.equal(JSON.parse(readFileSync(authFile, "utf8")).deepseek.key, "test");
  assert.equal(readFileSync(file, "utf8"), original);
  rmSync(lock, { recursive: true });

  await withPiProvider(paseo, () => removeModelProvider({ provider: "deepseek" }, paseo));
  assert.deepEqual((await withPiProvider(paseo, () => configuredModels({}))).models, []);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).providers, { openai: config.providers.openai });
  await withPiProvider(paseo, () => removeModelProvider({ provider: "xai" }, paseo));
  await withPiProvider(paseo, () => removeModelProvider({ provider: "openai" }, paseo));
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { $schema: config.$schema, providers: {} });
  assert.deepEqual(JSON.parse(readFileSync(authFile, "utf8")), { openai: oauth });
  const catalog = await withPiProvider(paseo, () => listPluginModels({}));
  assert.ok(catalog.models.some(({ provider, id }) => provider === "openai" && id === "gpt"));
});

test("concurrent Paseo Pi operations keep launch environment and files in their own provider directory", async () => {
  const first = path.join(root, "batch-models");
  const second = path.join(root, "remove-existing-models");
  const host = (dir: string) => ({
    config: { get: async () => ({ config: {
      envOverrides: { TEST_PI_PROVIDER: "configured", PI_CODING_AGENT_DIR: agentDir },
      providers: { pi: { command: [fakePi, "--provider-launch"], env: { PI_CODING_AGENT_DIR: dir } } },
    } }) },
  }) as unknown as PaseoApi;

  const [left, right] = await Promise.all([first, second].map((directory) => withPiProvider(host(directory), async () => {
    const list = await listPluginModels({ refresh: true });
    assert.equal(list.error, null);
    return { list: list.models, settings: await readSettings({ scope: "global" }) };
  })));

  assert.equal(left.settings.path, path.join(first, "settings.json"));
  assert.equal(right.settings.path, path.join(second, "settings.json"));
  assert.deepEqual(left.list.map(({ provider, id }) => [provider, id]), [["gateway", "builtin"]]);
  assert.ok(right.list.some(({ provider }) => provider === "deepseek"));
  assert.equal((await readSettings({ scope: "global" })).path, path.join(agentDir, "settings.json"));
});
