import { CUSTOM_MODEL_APIS } from "../shared/contracts";
import { rpcBootstrap } from "./rpc";

export const providerLoginCommand = "paseo-provider-catalog";

// Loaded only by the plugin's disposable Pi RPC process.
export const providerLoginExtension = String.raw`
import { getApiProvider, getModels, getProviders } from "@earendil-works/pi-ai";
import { ModelRuntime, SettingsManager } from "@earendil-works/pi-coding-agent";

const send = (ctx, kind, value) => ctx.ui.notify(JSON.stringify({ kind, value }));
// Pi's OAuth registry also contains providers without a static chat model.
const runtimeOAuthIds = ["cursor", "google-antigravity", "openai"];
const customModelApis = ${JSON.stringify(CUSTOM_MODEL_APIS)};

export default function (pi) {
  ${rpcBootstrap}
  pi.registerCommand(${JSON.stringify(providerLoginCommand)}, {
    handler: async (args, ctx) => {
      try {
        const registry = ctx.modelRegistry;
        const request = JSON.parse(args);
        const catalogProviders = getProviders();
        const ids = new Set([
          ...catalogProviders,
          ...runtimeOAuthIds,
          ...registry.getRegisteredProviderIds(),
          ...registry.getAll().map((model) => model.provider),
        ]);
        ids.delete("openai-codex");
        const providers = [...ids].flatMap((id) => {
          const provider = registry.getProvider(id);
          const oauth = provider?.auth?.oauth;
          if (oauth?.isSubscription !== true) return [];
          return [{
            id,
            name: oauth.name,
            signedIn: registry.isUsingOAuth({ provider: id }),
          }];
        }).sort((a, b) => a.name.localeCompare(b.name));

        if (request.type === "model-details") {
          const model = registry.findOfType("chat", request.provider, request.id);
          if (!model) throw new Error("This catalog chat model is no longer available.");
          const { contextWindow, maxTokens, reasoning, input } = model;
          send(ctx, "result", { contextWindow, maxTokens, reasoning, input });
          return;
        }
        if (request.type === "logout") {
          if (!providers.some((provider) => provider.id === request.provider && provider.signedIn)) {
            throw new Error("This provider has no saved subscription login.");
          }
          const runtime = await ModelRuntime.create({ refreshOnCreate: false });
          await runtime.logout(request.provider);
          send(ctx, "result", true);
          return;
        }
        if (request.type === "chatgpt-device" || request.type === "login") {
          const id = request.type === "chatgpt-device" ? "openai" : request.provider;
          const provider = providers.find((entry) => entry.id === id);
          if (!provider) throw new Error("Pi does not expose this subscription login.");
          if (provider.signedIn) throw new Error("Sign out of this provider before signing in again.");
        }
        if (request.type === "chatgpt-device") {
          const settings = SettingsManager.create(ctx.cwd);
          const device = settings.getOrCreateDeviceId();
          await settings.flush();
          if (settings.drainErrors().length) throw new Error("Pi could not save the ChatGPT device ID.");
          send(ctx, "result", device);
          return;
        }
        if (request.type === "login") {
          const id = request.provider;
          const runtime = await ModelRuntime.create({ refreshOnCreate: false });
          await runtime.login(id, "oauth", {
            notify: (event) => send(ctx, "event", event),
            async prompt(prompt) {
              try {
                let answer;
                if (prompt.type === "select") {
                  const labels = prompt.options.map((option, index) => (index + 1) + ". " + option.label);
                  const selected = await ctx.ui.select(prompt.message, labels, { signal: prompt.signal });
                  answer = prompt.options[labels.indexOf(selected)]?.id;
                } else {
                  answer = await ctx.ui.input(prompt.message, prompt.placeholder, {
                    signal: prompt.signal,
                    secret: prompt.type === "secret" || prompt.type === "manual_code",
                  });
                }
                if (answer === undefined) throw new Error("Login cancelled");
                return answer;
              } finally {
                send(ctx, "prompt-closed");
              }
            },
          });
          send(ctx, "result", true);
          return;
        }
        if (request.type !== "catalog") throw new Error("Unknown provider request.");
        const supportedApis = customModelApis.filter((api) => typeof getApiProvider(api)?.stream === "function");
        const presets = catalogProviders.flatMap((id) => {
          const model = getModels(id).find((entry) => supportedApis.includes(entry.api) && typeof entry.baseUrl === "string");
          if (!model) return [];
          let url;
          try { url = new URL(model.baseUrl); } catch { return []; }
          if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return [];
          url.search = "";
          url.hash = "";
          return [{ id, label: registry.getProviderDisplayName(id), api: model.api, baseUrl: url.href }];
        });
        send(ctx, "result", { providers, presets, customModelApis: supportedApis });
      } catch (error) {
        send(ctx, "error", error instanceof Error ? error.message : String(error));
      }
    },
  });
}
`;
