import { subagentCreateRpc, subagentListRpc } from "../shared/subagents";
import { createSubagent, listSubagents } from "./subagents";
import type { PaseoApi } from "./paseo";
import type { PluginRpcContract, RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { input as ZodInput, output as ZodOutput, ZodType } from "zod";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { chatToolDefaultsRpc, chatToolPolicyRpc } from "../shared/chat-policy";
import { addFollowUpRpc, listFollowUpsRpc, removeFollowUpRpc } from "../shared/chat-follow-ups";
import type { ChatToolPolicyRuntime } from "./chat-policy";
import type { PluginRpcWire } from "../shared/contracts";
import {
  authCheckRpc,
  catalogRpc,
  dirInfoRpc,
  defaultToolsReadRpc,
  defaultToolsWriteRpc,
  defaultsWriteRpc,
  doctorRpc,
  extensionsInfoRpc,
  extensionsListRpc,
  extensionsRunRpc,
  extensionCommandAnswerRpc,
  extensionCommandRunRpc,
  extensionCommandStartRpc,
  extensionCommandStopRpc,
  extensionCommandsRpc,
  extensionConfigReadRpc,
  extensionConfigWriteRpc,
  extensionsSearchRpc,
  modelsRpc,
  addCustomModelRpc,
  discoverModelsRpc,
  importModelsRpc,
  configuredModelsRpc,
  customModelDetailsRpc,
  setModelProviderKeyRpc,
  manageCustomModelRpc,
  overviewRpc,
  runControlRpc,
  runFilesRpc,
  runGetRpc,
  runOutputRpc,
  runsListRpc,
  runStartRpc,
  runSteerRpc,
  sessionsListRpc,
  sessionsPruneRpc,
  sessionsRemoveRpc,
  settingsReadRpc,
  settingsWriteRpc,
  statsRpc,
  syncPiProviderRpc,
  updateRpc,
  usageRpc,
  workflowDeleteRpc,
  workflowDraftRpc,
  workflowGetRpc,
  workflowSaveRpc,
  workflowsListRpc,
} from "../shared/contracts";
import {
  authCheck,
  doctor,
  extensionInfo,
  listExtensions,
  listSessions,
  models,
  pruneSessions,
  readSettings,
  readSettingsFile,
  removeSessions,
  runExtension,
  searchExtensions,
  stats,
  update,
  usage,
  writeDefaults,
  writeSettings,
} from "./manage";
import { addCustomModel, configuredModels, customModelDetails, importModels, manageCustomModel, setModelProviderKey } from "./custom-models";
import { discoverModels } from "./model-discovery";
import { providerSettingsFile, readDefaultTools, refreshPiModels, writeDefaultTools } from "./default-tools";
import { agentDir, piBinary, piVersion, syncPiProvider } from "./pi";
import { activeCounts, controlRun, getRun, listRuns, runFiles, runOutput, startRunRpc, steerRun, workflowsExtension } from "./runs";
import { agentStatus, statusSummary, stopTask, taskLog } from "./status";
import { answerExtensionCommand, deferredConfig, deferredOptions, deferredSet, extensionCommands, readExtensionConfig, runExtensionCommand, startExtensionCommand, stopExtensionCommand, writeExtensionConfig } from "./extensions";
import { deferredConfigRpc, deferredOptionsRpc, deferredSetRpc } from "../shared/deferred";
import { dirInfo } from "./where";
import { claudeRunRpc, claudeStateRpc } from "../shared/claude";
import { routerPolicySaveRpc, routerProfilesSaveRpc, routerRunRpc, routerStateRpc } from "../shared/router";
import { routerState, runRouter, saveRouterPolicy, saveRouterProfiles } from "./router";
import { claudeRun, claudeState } from "./claude";
import {
  contextRpc,
  fileDeleteRpc,
  fileWriteRpc,
  promptCreateRpc,
  promptsRpc,
  resourceReadRpc,
  resourceToggleRpc,
  skillCreateRpc,
  skillDeleteRpc,
  skillsRpc,
} from "../shared/resources";
import { context, createPrompt, createSkill, deleteFile, deleteSkill, prompts, readResource, skills, toggleResource, writeFile } from "./resources";
import { agentStatusRpc, statusSummaryRpc, taskLogRpc, taskStopRpc } from "../shared/status";
import { catalog, deleteWorkflow, draftWorkflow, getWorkflow, listWorkflows, saveWorkflowRpc } from "./workflows";
import {
  mcpAddRpc,
  mcpListRpc,
  mcpLoginCancelRpc,
  mcpLoginRedirectRpc,
  mcpLoginStartRpc,
  mcpLoginStatusRpc,
  mcpLogoutRpc,
  mcpRemoveRpc,
  mcpToggleRpc,
} from "../shared/mcp";
import { addMcp, cancelLogin, listMcp, loginStatus, logoutMcp, redirectLogin, removeMcp, startLogin, toggleMcp } from "./mcp";

async function overview(_input: RpcInput<typeof overviewRpc>, paseo: PaseoApi): Promise<RpcOutput<typeof overviewRpc>> {
  const path = piBinary();
  let version: string | null = null;
  let error: string | null = path ? null : "pi was not found. Set its path in the plugin settings.";
  if (path) {
    try {
      version = await piVersion();
      if (!version) error = `${path} --version failed`;
    } catch (cause) {
      error = (cause as Error).message;
    }
  }
  let defaults = { provider: null as string | null, model: null as string | null, thinking: null as string | null };
  try {
    const settings = await readSettingsFile(await providerSettingsFile(paseo));
    const read = (key: string) => (typeof settings[key] === "string" ? (settings[key] as string) : null);
    defaults = { provider: read("defaultProvider"), model: read("defaultModel"), thinking: read("defaultThinkingLevel") };
  } catch {
    // An unreadable settings.json shows no defaults; doctor names the problem.
  }
  const extension = await workflowsExtension();
  return {
    pi: { path, version, error },
    agentDir: agentDir(),
    defaults,
    workflows: {
      installed: extension.installed,
      version: extension.version,
      runner: extension.runner ? [extension.runner.command, ...extension.runner.args].join(" ") : null,
      error: extension.error,
    },
    runs: await activeCounts(),
    pid: process.pid,
  };
}

/**
 * Registers every RPC. `remember` keeps the daemon session of the handler context: it lives as
 * long as the plugin process, and the run watcher uses it to report run ends to agents.
 */
export function registerHandlers(server: PluginServerContext, remember: (paseo: PaseoApi) => void, chatPolicy: ChatToolPolicyRuntime): void {
  const handle = <I extends ZodType, O extends ZodType>(
    contract: PluginRpcContract<I, O>,
    handler: (input: ZodOutput<I>, paseo: PaseoApi) => PluginRpcWire<ZodInput<O>> | Promise<PluginRpcWire<ZodInput<O>>>,
  ) => {
    server.handle(contract, (input, context) => {
      remember(context.paseo);
      return handler(input, context.paseo);
    });
  };

  handle(overviewRpc, overview);
  handle(syncPiProviderRpc, syncPiProvider);
  handle(doctorRpc, doctor);
  handle(authCheckRpc, authCheck);
  handle(updateRpc, update);
  handle(modelsRpc, models);
  handle(addCustomModelRpc, addCustomModel);
  handle(discoverModelsRpc, discoverModels);
  handle(importModelsRpc, importModels);
  handle(configuredModelsRpc, configuredModels);
  handle(customModelDetailsRpc, customModelDetails);
  handle(setModelProviderKeyRpc, setModelProviderKey);
  handle(manageCustomModelRpc, manageCustomModel);
  handle(settingsReadRpc, readSettings);
  handle(settingsWriteRpc, writeSettings);
  handle(defaultsWriteRpc, async (input, paseo) => {
    const result = await writeDefaults(input, await providerSettingsFile(paseo));
    if (input.model !== undefined || input.provider !== undefined || input.thinking !== undefined) {
      return { ...result, refreshError: await refreshPiModels(paseo) };
    }
    return result;
  });
  handle(defaultToolsReadRpc, readDefaultTools);
  handle(defaultToolsWriteRpc, writeDefaultTools);
  handle(chatToolDefaultsRpc, ({ agentId }, paseo) => chatPolicy.defaults(agentId, paseo));
  handle(chatToolPolicyRpc, (input, paseo) => chatPolicy.update(input, paseo));
  handle(listFollowUpsRpc, ({ agentId }) => chatPolicy.followUps(agentId));
  handle(addFollowUpRpc, ({ agentId, text, delivery }, paseo) => chatPolicy.addFollowUp(agentId, text, delivery, paseo));
  handle(removeFollowUpRpc, ({ agentId, id, delivery }) => chatPolicy.removeFollowUp(agentId, id, delivery));
  handle(sessionsListRpc, listSessions);
  handle(sessionsRemoveRpc, removeSessions);
  handle(sessionsPruneRpc, pruneSessions);
  handle(statsRpc, stats);
  handle(dirInfoRpc, dirInfo);
  handle(statusSummaryRpc, (_input, paseo) => statusSummary(paseo));
  handle(agentStatusRpc, (input, paseo) => agentStatus(input, paseo));
  handle(taskLogRpc, taskLog);
  handle(taskStopRpc, stopTask);
  handle(usageRpc, usage);

  handle(extensionsListRpc, listExtensions);
  handle(extensionsSearchRpc, searchExtensions);
  handle(extensionsInfoRpc, extensionInfo);
  handle(extensionsRunRpc, runExtension);
  handle(extensionCommandsRpc, extensionCommands);
  handle(extensionCommandRunRpc, runExtensionCommand);
  handle(extensionCommandStartRpc, startExtensionCommand);
  handle(extensionCommandAnswerRpc, answerExtensionCommand);
  handle(extensionCommandStopRpc, stopExtensionCommand);
  handle(extensionConfigReadRpc, readExtensionConfig);
  handle(subagentCreateRpc, createSubagent);
  handle(subagentListRpc, listSubagents);
  handle(extensionConfigWriteRpc, writeExtensionConfig);
  handle(deferredConfigRpc, deferredConfig);
  handle(deferredSetRpc, deferredSet);
  handle(deferredOptionsRpc, deferredOptions);

  handle(contextRpc, context);
  handle(skillsRpc, skills);
  handle(promptsRpc, prompts);
  handle(resourceToggleRpc, toggleResource);
  handle(skillCreateRpc, createSkill);
  handle(skillDeleteRpc, deleteSkill);
  handle(promptCreateRpc, createPrompt);
  handle(resourceReadRpc, readResource);
  handle(fileWriteRpc, writeFile);
  handle(fileDeleteRpc, deleteFile);
  handle(claudeStateRpc, claudeState);
  handle(claudeRunRpc, claudeRun);
  handle(routerStateRpc, routerState);
  handle(routerPolicySaveRpc, saveRouterPolicy);
  handle(routerProfilesSaveRpc, saveRouterProfiles);
  handle(routerRunRpc, runRouter);

  handle(mcpListRpc, listMcp);
  handle(mcpToggleRpc, toggleMcp);
  handle(mcpAddRpc, addMcp);
  handle(mcpRemoveRpc, removeMcp);
  handle(mcpLogoutRpc, logoutMcp);
  handle(mcpLoginStartRpc, (input) => startLogin(input));
  handle(mcpLoginStatusRpc, loginStatus);
  handle(mcpLoginRedirectRpc, redirectLogin);
  handle(mcpLoginCancelRpc, cancelLogin);

  handle(workflowsListRpc, listWorkflows);
  handle(workflowGetRpc, getWorkflow);
  handle(workflowSaveRpc, saveWorkflowRpc);
  handle(workflowDeleteRpc, deleteWorkflow);
  handle(catalogRpc, catalog);
  handle(workflowDraftRpc, draftWorkflow);

  handle(runsListRpc, listRuns);
  handle(runGetRpc, getRun);
  handle(runOutputRpc, runOutput);
  handle(runFilesRpc, runFiles);
  handle(runStartRpc, (input, paseo) => startRunRpc(input, paseo));
  handle(runControlRpc, async ({ id, action, decision }) => ({
    message: await controlRun(id, action, decision),
  }));
  handle(runSteerRpc, async ({ id, message }) => ({ message: await steerRun(id, message) }));
}
