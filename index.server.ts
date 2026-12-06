import type { PaseoApi } from "./server/paseo";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pluginSettings } from "./shared/contracts";
import { ChatToolPolicyRuntime } from "./server/chat-policy";
import { stopCommandSessions } from "./server/extensions";
import { registerHandlers } from "./server/handlers";
import { stopLogins } from "./server/mcp";
import { applySettings, currentSettings } from "./server/pi";
import { releaseRuns, startWatcher } from "./server/runs";
import { agentTools } from "./server/tools";

export default function contribute(server: PluginServerContext) {
  const chatPolicy = new ChatToolPolicyRuntime();
  let paseo: PaseoApi | null = null;
  const remember = (api: PaseoApi) => {
    paseo = api;
  };

  const settings = server.registerSettings(pluginSettings);
  const unsubscribe = settings.subscribe((state) => {
    if (state.status === "ready") applySettings(state.values);
  });
  void settings.read().then((state) => {
    if (state.status === "ready") applySettings(state.values);
  });

  registerHandlers(server, remember, chatPolicy);

  server.addHook("agent.open.before", async ({ request }, context) => {
    remember(context.paseo);
    const launch = await chatPolicy.open(request, context.paseo);
    const mode = currentSettings().agentTools;
    if (mode === "off" || (mode === "non-pi" && request.provider === "pi")) return launch;
    return { ...launch, tools: [...launch.tools, ...agentTools] };
  });
  server.addHook("agent.archive.after", async ({ agent }) => {
    if (agent.provider === "pi") await chatPolicy.archive(agent.id);
  });

  const stopWatcher = startWatcher(() => paseo);

  return async () => {
    stopWatcher();
    stopCommandSessions();
    unsubscribe();
    stopLogins();
    await releaseRuns();
  };
}
