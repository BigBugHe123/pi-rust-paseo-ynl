import { stopProviderLogins } from "./server/provider-login";
import type { PaseoApi } from "./server/paseo";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pluginSettings } from "./shared/contracts";
import { ChatToolPolicyRuntime } from "./server/chat-policy";
import { stopCommandSessions } from "./server/extensions";
import { registerHandlers } from "./server/handlers";
import { stopLogins } from "./server/mcp";
import { agentDir, withPiProvider } from "./server/pi";
import { startWatcher } from "./server/runs";
import { applySettings, currentSettings } from "./server/settings";
import { agentTools } from "./server/tools";

export default function contribute(server: PluginServerContext) {
  const chatPolicy = new ChatToolPolicyRuntime();
  const watchers = new Map<string, () => Promise<void>>();
  const withPi = <T>(paseo: PaseoApi, work: () => T | Promise<T>) =>
    withPiProvider(paseo, () => {
      const directory = agentDir();
      if (!watchers.has(directory)) watchers.set(directory, startWatcher(paseo));
      return work();
    });
  const tools = agentTools.map((tool) => ({
    ...tool,
    execute: (input: unknown, context: Parameters<typeof tool.execute>[1]) =>
      withPi(context.paseo, () => tool.execute(input, context)),
  }));

  const settings = server.registerSettings(pluginSettings);
  let receivedSettings = false;
  const unsubscribe = settings.subscribe((state) => {
    if (state.status !== "ready") return;
    receivedSettings = true;
    applySettings(state.values);
  });
  const ready = settings.read().then((state) => {
    if (!receivedSettings && state.status === "ready") applySettings(state.values);
  }).catch((error) => console.error("Pi Rust plugin settings:", error));

  registerHandlers(server, async (paseo, work) => {
    await ready;
    return withPi(paseo, work);
  }, chatPolicy);

  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    await ready;
    return withPi(paseo, async () => {
      const launch = await chatPolicy.open(request, paseo);
      const mode = currentSettings().agentTools;
      if (mode === "off" || (mode === "non-pi" && request.provider === "pi")) return launch;
      return { ...launch, tools: [...launch.tools, ...tools] };
    });
  });
  server.addHook("agent.archive.after", async ({ agent }) => {
    if (agent.provider === "pi") await chatPolicy.archive(agent.id);
  });

  return async () => {
    stopCommandSessions();
    unsubscribe();
    stopLogins();
    stopProviderLogins();
    await Promise.all([...watchers.values()].map((stop) => stop()));
    watchers.clear();
  };
}
