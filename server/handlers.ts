import { providerLoginAnswerRpc, providerLoginCancelRpc, providerLoginListRpc, providerLogoutRpc, providerLoginStartRpc, providerLoginStatusRpc } from "../shared/provider-login";
import { answerProviderLogin, cancelProviderLogin, listProviderLogins, logoutProvider, providerLoginStatus, startProviderLogin } from "./provider-login";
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
  discoverConfiguredModelRpc,
  importModelsRpc,
  configuredModelsRpc,
  catalogModelDetailsRpc,
  editCatalogModelRpc,
  customModelDetailsRpc,
  setModelProviderKeyRpc,
  editCustomModelRpc,
  removeModelProviderRpc,
  overviewRpc,
  piExecutableReadRpc,
  piExecutableWriteRpc,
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
  removeSessions,
  runExtension,
  searchExtensions,
  stats,
  update,
  usage,
  writeSettings,
} from "./manage";
import { addCustomModel, catalogModelDetails, editCatalogModel, configuredModels, customModelDetails, discoverConfiguredModel, editCustomModel, importModels, removeModelProvider, setModelProviderKey } from "./custom-models";
import { discoverModels } from "./model-discovery";
import { refreshPiModels, readDefaultTools, writeDefaultTools } from "./default-tools";
import { currentPi, setPiExecutable, agentDir, piCommandPath, piEnv } from "./pi";
import { piVersion } from "./pi-cli";
import { readSettingsFile, settingsPath } from "./pi-config";
import { activeCounts, controlRun, getRun, listRuns, runFiles, runOutput, startRunRpc, steerRun, workflowsExtension } from "./runs";
import { agentStatus, statusSummary, stopTask, taskLog } from "./status";
import { answerExtensionCommand, deferredConfig, deferredOptions, deferredSet, extensionCommands, readExtensionConfig, runExtensionCommand, startExtensionCommand, stopExtensionCommand, writeExtensionConfig } from "./extensions";
import { deferredConfigRpc, deferredOptionsRpc, deferredSetRpc } from "../shared/deferred";
import { dirInfo } from "./where";
import { claudeRunRpc, claudeStateRpc } from "../shared/claude";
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

async function overview(_input: RpcInput<typeof overviewRpc>): Promise<RpcOutput<typeof overviewRpc>> {
  const path = piCommandPath();
  let version: string | null = null;
  let error: string | null = path ? null : "Pi was not found. Configure the Pi provider in Paseo.";
  if (path) {
    try {
      version = await piVersion();
      if (!version) error = `${path} --version failed`;
    } catch (cause) {
      error = (cause as Error).message;
    }
  }
  const settingsFile = settingsPath("global");
  let defaults = { path: settingsFile, provider: null as string | null, model: null as string | null, thinking: null as string | null };
  try {
    const settings = await readSettingsFile(settingsFile);
    const read = (key: string) => (typeof settings[key] === "string" ? (settings[key] as string) : null);
    defaults = { path: settingsFile, provider: read("defaultProvider"), model: read("defaultModel"), thinking: read("defaultThinkingLevel") };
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
 * Registers the typed RPC contracts under the host's Pi configuration.
 */
export function registerHandlers(server: PluginServerContext, withPi: <T>(paseo: PaseoApi, work: () => T | Promise<T>) => Promise<T>, chatPolicy: ChatToolPolicyRuntime): void {
  const handle = <I extends ZodType, O extends ZodType>(
    contract: PluginRpcContract<I, O>,
    handler: (input: ZodOutput<I>, paseo: PaseoApi) => PluginRpcWire<ZodInput<O>> | Promise<PluginRpcWire<ZodInput<O>>>,
  ) => {
    server.handle(contract, (input, { paseo }) => withPi(paseo, () => handler(input, paseo)));
  };

  handle(overviewRpc, overview);
  handle(piExecutableReadRpc, () => ({ command: currentPi().command[0] }));
  handle(piExecutableWriteRpc, async ({ command }, paseo) => {
    const result = await setPiExecutable(command, paseo);
    return { command: result.command, refreshError: result.changed ? await refreshPiModels(paseo) : undefined };
  });
  handle(doctorRpc, doctor);
  handle(authCheckRpc, authCheck);
  handle(providerLoginListRpc, listProviderLogins);
  handle(providerLogoutRpc, logoutProvider);
  handle(providerLoginStartRpc, startProviderLogin);
  handle(providerLoginStatusRpc, providerLoginStatus);
  handle(providerLoginAnswerRpc, answerProviderLogin);
  handle(providerLoginCancelRpc, cancelProviderLogin);
  handle(updateRpc, update);
  handle(modelsRpc, models);
  handle(addCustomModelRpc, addCustomModel);
  handle(discoverModelsRpc, (input) => discoverModels(input, piEnv()));
  handle(discoverConfiguredModelRpc, discoverConfiguredModel);
  handle(importModelsRpc, importModels);
  handle(configuredModelsRpc, configuredModels);
  handle(customModelDetailsRpc, customModelDetails);
  handle(catalogModelDetailsRpc, catalogModelDetails);
  handle(editCatalogModelRpc, editCatalogModel);
  handle(setModelProviderKeyRpc, setModelProviderKey);
  handle(editCustomModelRpc, editCustomModel);
  handle(removeModelProviderRpc, removeModelProvider);
  handle(settingsReadRpc, readSettings);
  handle(settingsWriteRpc, writeSettings);
  handle(defaultToolsReadRpc, readDefaultTools);
  handle(defaultToolsWriteRpc, writeDefaultTools);
  handle(chatToolDefaultsRpc, ({ agentId }) => chatPolicy.defaults(agentId));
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
  handle(runStartRpc, startRunRpc);
  handle(runControlRpc, async ({ id, action, decision }) => ({
    message: await controlRun(id, action, decision),
  }));
  handle(runSteerRpc, async ({ id, message }) => ({ message: await steerRun(id, message) }));
}
