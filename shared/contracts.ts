import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { DECISIONS, OutputEntrySchema, RunDetailSchema, RunSummarySchema } from "./runs";
import { THINKING_LEVELS, WorkflowJsonSchema } from "./workflow";

// Matches the SDK's accepted wire type when the underlying schema is generic.
export type PluginRpcWire<Value> = Value extends Uint8Array ? Uint8Array : Value;

// Settings ------------------------------------------------------------------------------------

export const AGENT_TOOL_MODES = ["all", "non-pi", "off"] as const;

export const PI_PERMISSION_MODES = ["auto", "ask", "bypass"] as const;
export type PiPermissionMode = (typeof PI_PERMISSION_MODES)[number];
const PiPermissionModeSchema = z.enum(PI_PERMISSION_MODES);

export const pluginSettings = defineSettings({
  id: "pi-rust",
  scope: "host",
  version: 1,
  schema: z.object({
    /** The `pi-rust-ext` binary that runs workflows; empty reads the installed workflows package. */
    runnerPath: z.string().default(""),
    permissionMode: PiPermissionModeSchema.default("auto"),
    /** Runs started from Paseo keep going when the plugin stops. */
    defaultBackground: z.boolean().default(true),
    /** Which Paseo agents get the `pi_workflows` and `pi_extensions` tools. */
    agentTools: z.enum(AGENT_TOOL_MODES).default("all"),
    /** Send the run report to the Paseo agent that started a run when the run ends. */
    reportToAgent: z.boolean().default(true),
  }),
});

export type PluginSettingsValues = z.output<typeof pluginSettings.schema>;

// Shared shapes -------------------------------------------------------------------------------

export const ScopeArg = z.enum(["global", "project"]);
export type ScopeName = z.infer<typeof ScopeArg>;

export const CommandResultSchema = z.object({
  ok: z.boolean(),
  code: z.number().nullable(),
  output: z.string(),
});
export type CommandResult = z.infer<typeof CommandResultSchema>;

const JsonRecord = z.record(z.string(), z.unknown());

// Overview ------------------------------------------------------------------------------------

export const piExecutableReadRpc = defineRpc({
  name: "pi.executable.read",
  input: z.object({}),
  output: z.object({ command: z.string() }),
});

export const piExecutableWriteRpc = defineRpc({
  name: "pi.executable.write",
  input: z.object({ command: z.string().trim().max(4096) }).strict(),
  output: z.object({ command: z.string(), refreshError: z.string().optional() }),
});

export const overviewRpc = defineRpc({
  name: "pi.overview",
  input: z.object({ cwd: z.string().optional() }),
  output: z.object({
    pi: z.object({ path: z.string().nullable(), version: z.string().nullable(), error: z.string().nullable() }),
    agentDir: z.string(),
    defaults: z.object({
      path: z.string(),
      provider: z.string().nullable(),
      model: z.string().nullable(),
      thinking: z.string().nullable(),
    }),
    workflows: z.object({
      installed: z.boolean(),
      version: z.string().nullable(),
      runner: z.string().nullable(),
      error: z.string().nullable(),
    }),
    runs: z.object({ active: z.number(), approvals: z.number() }),
    pid: z.number(),
  }),
});

export const doctorRpc = defineRpc({
  name: "pi.doctor",
  input: z.object({ cwd: z.string().optional() }),
  output: z.object({ report: JsonRecord.nullable(), error: z.string().nullable() }),
});

/** A provider or model name that pi reads as a flag value. */
const PiName = z.string().regex(/^[^\s-]\S*$/, "a provider or model name");

export const AuthTargetSchema = z
  .object({ provider: PiName.nullable(), model: PiName.nullable() })
  .refine((target) => target.provider !== null || target.model !== null, "a provider or a model");
export type AuthTarget = z.infer<typeof AuthTargetSchema>;

export const AuthCheckSchema = z.object({
  /** `ready`, `not_ready`, and `invalid` are pi's answers; `failed` means pi printed none. */
  status: z.enum(["ready", "not_ready", "invalid", "failed"]),
  /** The provider pi resolved, or the requested name when it resolved none. */
  provider: z.string(),
  /** `oauth` or `api_key`, when ready. */
  authType: z.string().nullable(),
  /** pi's reason code, such as `credentials_not_configured`. */
  reason: z.string().nullable(),
  /** What pi printed on stderr when it gave no answer. */
  error: z.string().nullable(),
});
export type AuthCheck = z.infer<typeof AuthCheckSchema>;

/** `pi auth check --no-refresh` for each target; results keep the order of the targets. */
export const authCheckRpc = defineRpc({
  name: "pi.auth.check",
  input: z.object({ targets: z.array(AuthTargetSchema).max(64) }),
  output: z.object({ results: z.array(AuthCheckSchema) }),
});

export const UPDATE_TARGETS = ["self", "extensions", "models", "all"] as const;

export const updateRpc = defineRpc({
  name: "pi.update",
  input: z.object({ target: z.enum(UPDATE_TARGETS), force: z.boolean().optional() }),
  output: CommandResultSchema,
});

export const ModelSchema = z.object({
  provider: z.string(),
  id: z.string(),
  context: z.string(),
  maxOut: z.string(),
  thinking: z.boolean(),
  images: z.boolean(),
});
export type ModelInfo = z.infer<typeof ModelSchema>;

export const modelsRpc = defineRpc({
  name: "pi.models",
  input: z.object({ refresh: z.boolean().optional() }),
  output: z.object({ models: z.array(ModelSchema), error: z.string().nullable() }),
});

export const CUSTOM_MODEL_APIS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"] as const;

const providerId = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/).refine((id) => id !== "constructor" && id !== "prototype");
const modelBaseUrl = z.string().trim().url().refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
});
const modelApiKey = z.string().trim().refine((value) => !value.startsWith("!") && !/[\r\n]/.test(value));
const modelHeaders = z.array(z.object({
  name: z.string().trim().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/),
  value: z.string().trim().min(1).refine((value) => !/^[!]|[\r\n]/.test(value)),
})).max(32);

export const MODEL_COST_FIELDS = ["input", "output", "cacheRead", "cacheWrite"] as const;
const tokenLimit = z.number().int().positive().max(2147483647);
const modelId = z.string().trim().min(1).max(512);
const modelCostSchema = z.partialRecord(z.enum(MODEL_COST_FIELDS), z.number().nonnegative());
const modelThinkingSchema = z.partialRecord(z.enum(THINKING_LEVELS), z.string().trim().min(1).nullable());

const providerConnection = z.object({
  baseUrl: modelBaseUrl,
  api: z.enum(CUSTOM_MODEL_APIS),
  apiKey: modelApiKey.optional(),
  providerHeaders: modelHeaders.optional(),
});
const discoveredModel = z.object({
  id: modelId,
  name: z.string().max(512).optional(),
  contextWindow: tokenLimit.optional(),
  maxTokens: tokenLimit.optional(),
  reasoning: z.boolean().optional(),
  imageInput: z.boolean().optional(),
  thinkingLevelMap: modelThinkingSchema.optional(),
});
export type DiscoveredModel = z.infer<typeof discoveredModel>;

export const discoverModelsRpc = defineRpc({
  name: "pi.models.discover",
  input: providerConnection,
  output: z.object({ models: z.array(discoveredModel), baseUrl: modelBaseUrl }),
});

export const importModelsRpc = defineRpc({
  name: "pi.models.import",
  input: providerConnection.extend({
    provider: providerId,
    models: z.array(discoveredModel).min(1).max(20000),
  }),
  output: z.object({ path: z.string(), added: z.number().int(), refreshError: z.string().optional() }),
});

export const configuredModelsRpc = defineRpc({
  name: "pi.models.configured",
  input: z.object({}),
  output: z.object({
    models: z.array(z.object({ provider: z.string(), id: z.string(), name: z.string() })),
    keyConnections: z.array(z.string()).optional(),
    connections: z.array(z.string()),
  }),
});

// Pi Rust's models.json defaults for custom model definitions.
export const CUSTOM_MODEL_DEFAULT_CONTEXT = 128000;
export const CUSTOM_MODEL_DEFAULT_MAX_TOKENS = 16384;
const modelTarget = z.object({ provider: providerId, id: modelId });
const editableModel = z.object({
  name: z.string().trim().max(512),
  baseUrl: modelBaseUrl.nullable(),
  api: z.string().trim().min(1).max(128).nullable(),
  contextWindow: tokenLimit.nullable(),
  maxTokens: tokenLimit.nullable(),
  reasoning: z.boolean(),
  imageInput: z.boolean(),
  cost: modelCostSchema,
  thinkingLevelMap: modelThinkingSchema,
});

const catalogCapabilities = z.object({
  contextWindow: tokenLimit,
  maxTokens: tokenLimit,
  reasoning: z.boolean(),
  imageInput: z.boolean(),
});

export const catalogModelDetailsRpc = defineRpc({
  name: "pi.models.catalog.details",
  input: modelTarget,
  output: catalogCapabilities.extend({ overridden: z.boolean() }),
});

export const editCatalogModelRpc = defineRpc({
  name: "pi.models.catalog.edit",
  input: modelTarget.extend({ changes: catalogCapabilities.partial().strict().nullable() }),
  output: z.object({ refreshError: z.string().optional() }),
});

export const discoverConfiguredModelRpc = defineRpc({
  name: "pi.models.discover-configured",
  input: modelTarget,
  output: discoveredModel,
});

export const customModelDetailsRpc = defineRpc({
  name: "pi.models.details",
  input: modelTarget,
  output: editableModel.partial().extend({
    inheritedBaseUrl: modelBaseUrl.optional(),
    inheritedApi: z.string().optional(),
  }),
});

export const setModelProviderKeyRpc = defineRpc({
  name: "pi.models.provider.key",
  input: z.object({ provider: providerId, apiKey: modelApiKey.refine((value) => value.length > 0 && value.length <= 65536) }),
  output: z.object({ refreshError: z.string().optional() }),
});

export const removeModelProviderRpc = defineRpc({
  name: "pi.models.provider.remove",
  input: z.object({ provider: providerId }).strict(),
  output: z.object({ refreshError: z.string().optional() }),
});

export const editCustomModelRpc = defineRpc({
  name: "pi.models.edit",
  input: modelTarget.extend({
    changes: editableModel.partial().extend({ headers: modelHeaders.optional() }).strict(),
  }).strict(),
  output: z.object({ refreshError: z.string().optional() }),
});

export const addCustomModelRpc = defineRpc({
  name: "pi.models.add",
  input: z.object({
    ...providerConnection.shape,
    provider: providerId,
    id: modelId,
    name: editableModel.shape.name,
    contextWindow: tokenLimit,
    maxTokens: tokenLimit,
    reasoning: z.boolean(),
    imageInput: z.boolean(),
    cost: modelCostSchema.optional(),
    headers: modelHeaders.optional(),
    thinkingLevelMap: modelThinkingSchema.optional(),
    modelApi: z.enum(CUSTOM_MODEL_APIS).optional(),
    modelBaseUrl: modelBaseUrl.optional(),
  }).refine((value) => value.maxTokens <= value.contextWindow),
  output: z.object({ path: z.string(), refreshError: z.string().optional() }),
});

export const settingsReadRpc = defineRpc({
  name: "pi.settings.read",
  input: z.object({ scope: ScopeArg, cwd: z.string().optional() }),
  output: z.object({ path: z.string(), exists: z.boolean(), text: z.string() }),
});

export const settingsWriteRpc = defineRpc({
  name: "pi.settings.write",
  input: z.object({ scope: ScopeArg, cwd: z.string().optional(), text: z.string() }),
  output: z.object({ path: z.string() }),
});

export const PI_BASIC_TOOL_NAMES = ["read", "bash", "powershell", "edit", "write", "grep", "find", "ls"] as const;
export type PiBasicTool = (typeof PI_BASIC_TOOL_NAMES)[number];
const PiBasicToolSchema = z.enum(PI_BASIC_TOOL_NAMES);
export const PiThinkingLevelSchema = z.enum(THINKING_LEVELS);
const PiDefaultModelSchema = z.object({ provider: z.string(), id: z.string() });

export const defaultToolsReadRpc = defineRpc({
  name: "pi.settings.tools.read",
  input: z.object({}),
  output: z.object({
    path: z.string(),
    available: z.array(PiBasicToolSchema),
    selected: z.array(PiBasicToolSchema),
    configured: z.boolean(),
    model: PiDefaultModelSchema.nullable(),
    thinking: PiThinkingLevelSchema.nullable(),
  }),
});

export const defaultToolsWriteRpc = defineRpc({
  name: "pi.settings.tools.write",
  input: z.object({
    path: z.string(),
    selected: z.array(PiBasicToolSchema).max(PI_BASIC_TOOL_NAMES.length).optional(),
    model: PiDefaultModelSchema.nullable().optional(),
    thinking: PiThinkingLevelSchema.nullable().optional(),
  }),
  output: z.object({ path: z.string(), refreshError: z.string().optional() }),
});

const PiDuration = z.string().regex(/^\d+[smhdw]$/, "a number and a unit (s, m, h, d, w), such as 30d");

export const sessionsListRpc = defineRpc({
  name: "pi.sessions.list",
  input: z.object({ cwd: z.string().optional(), all: z.boolean(), limit: z.number().int().positive().optional() }),
  output: z.object({
    sessions: z.array(
      z.object({
        id: z.string(),
        shortId: z.string(),
        path: z.string(),
        cwd: z.string(),
        name: z.string().nullable(),
        firstMessage: z.string(),
        created: z.string().nullable(),
        modified: z.string().nullable(),
        messageCount: z.number(),
        cost: z.number(),
      }),
    ),
  }),
});

export const sessionsRemoveRpc = defineRpc({
  name: "pi.sessions.remove",
  input: z.object({ cwd: z.string().optional(), all: z.boolean(), ids: z.array(z.string()).min(1) }),
  output: CommandResultSchema,
});

export const sessionsPruneRpc = defineRpc({
  name: "pi.sessions.prune",
  input: z.object({
    cwd: z.string().optional(),
    all: z.boolean(),
    olderThan: PiDuration,
    dryRun: z.boolean(),
  }),
  output: CommandResultSchema,
});

export const statsRpc = defineRpc({
  name: "pi.stats",
  input: z.object({
    cwd: z.string().optional(),
    all: z.boolean(),
    /** Count only this recent period; omitted counts everything. */
    since: PiDuration.optional(),
  }),
  output: z.object({ report: JsonRecord.nullable(), error: z.string().nullable() }),
});

export const usageRpc = defineRpc({
  name: "pi.usage",
  input: z.object({}),
  output: z.object({ report: z.unknown(), error: z.string().nullable() }),
});

export const dirInfoRpc = defineRpc({
  name: "pi.dir",
  input: z.object({ cwd: z.string().min(1) }),
  output: z.object({
    cwd: z.string(),
    exists: z.boolean(),
    /** pi trusts the directory, so it reads its `.pi/` settings, extensions, and workflows. */
    trusted: z.boolean(),
    hasProjectPi: z.boolean(),
    git: z
      .object({
        top: z.string(),
        branch: z.string().nullable(),
        /** A linked worktree, whose `.pi/` files are its own and go away with it. */
        isWorktree: z.boolean(),
        mainCheckout: z.string(),
        dirty: z.boolean(),
      })
      .nullable(),
  }),
});
export type DirInfo = z.output<typeof dirInfoRpc.output>;

// Extensions ----------------------------------------------------------------------------------

export const ExtensionSchema = z.object({
  reference: z.string(),
  name: z.string(),
  description: z.string().optional(),
  enabled: z.boolean(),
  source: z.string(),
  builtin: z.boolean(),
});
export type ExtensionInfo = z.infer<typeof ExtensionSchema>;

export const PackageSchema = z.object({
  source: z.string(),
  path: z.string().nullable(),
  filtered: z.boolean(),
  scope: ScopeArg,
});
export type PackageInfo = z.infer<typeof PackageSchema>;

export const extensionsListRpc = defineRpc({
  name: "ext.list",
  input: z.object({ scope: ScopeArg, cwd: z.string().optional() }),
  output: z.object({ settingsFile: z.string(), extensions: z.array(ExtensionSchema), packages: z.array(PackageSchema) }),
});

export const MarketplaceEntrySchema = z.object({
  name: z.string(),
  version: z.string(),
  installed: z.string().nullable(),
  description: z.string(),
});
export type MarketplaceEntry = z.infer<typeof MarketplaceEntrySchema>;

export const extensionsSearchRpc = defineRpc({
  name: "ext.search",
  input: z.object({ query: z.string() }),
  output: z.object({ results: z.array(MarketplaceEntrySchema), error: z.string().nullable() }),
});

export const extensionsInfoRpc = defineRpc({
  name: "ext.info",
  input: z.object({ name: z.string().min(1) }),
  output: z.object({
    title: z.string(),
    description: z.string(),
    fields: z.record(z.string(), z.string()),
    text: z.string(),
  }),
});

export const EXTENSION_ACTIONS = ["install", "remove", "enable", "disable", "update"] as const;
export type ExtensionAction = (typeof EXTENSION_ACTIONS)[number];

export const extensionsRunRpc = defineRpc({
  name: "ext.run",
  input: z.object({
    action: z.enum(EXTENSION_ACTIONS),
    target: z.string().min(1),
    scope: ScopeArg,
    cwd: z.string().optional(),
  }),
  output: CommandResultSchema,
});

// Workflows -----------------------------------------------------------------------------------

export const WorkflowListItemSchema = z.object({
  name: z.string(),
  description: z.string(),
  mode: z.string(),
  context: z.string(),
  background: z.boolean(),
  source: ScopeArg,
  path: z.string(),
  stepCount: z.number(),
  taskCount: z.number(),
  inputs: z.array(z.string()),
  askModels: z.array(z.object({ target: z.number(), label: z.string() })),
  problems: z.array(z.string()),
  /** Each step with its effective model, for a pipeline view. */
  steps: z.array(
    z.object({
      name: z.string(),
      model: z.string().nullable(),
      thinking: z.string().nullable(),
      tasks: z.number(),
      approval: z.boolean(),
      loop: z.boolean(),
      wait: z.boolean(),
    }),
  ),
});
export type WorkflowListItem = z.infer<typeof WorkflowListItemSchema>;

export const workflowsListRpc = defineRpc({
  name: "wf.list",
  input: z.object({ cwd: z.string().optional() }),
  output: z.object({
    workflows: z.array(WorkflowListItemSchema),
    errors: z.array(z.string()),
    globalDir: z.string(),
    projectDir: z.string().nullable(),
    trusted: z.boolean(),
  }),
});

export const workflowGetRpc = defineRpc({
  name: "wf.get",
  input: z.object({ name: z.string().min(1), cwd: z.string().optional(), source: ScopeArg.optional() }),
  output: z.object({ workflow: WorkflowJsonSchema, source: ScopeArg, path: z.string() }),
});

export const workflowSaveRpc = defineRpc({
  name: "wf.save",
  input: z.object({
    workflow: WorkflowJsonSchema,
    scope: ScopeArg,
    cwd: z.string().optional(),
    /** The name and scope the workflow had when the editor opened; a rename removes the old file. */
    previous: z.object({ name: z.string(), scope: ScopeArg }).optional(),
    overwrite: z.boolean().optional(),
  }),
  output: z.object({ name: z.string(), path: z.string(), source: ScopeArg }),
});

export const workflowDeleteRpc = defineRpc({
  name: "wf.delete",
  input: z.object({ name: z.string().min(1), scope: ScopeArg, cwd: z.string().optional() }),
  output: z.object({ path: z.string() }),
});

export const catalogRpc = defineRpc({
  name: "wf.catalog",
  input: z.object({ cwd: z.string().optional(), refresh: z.boolean().optional() }),
  output: z.object({
    skills: z.array(z.string()),
    mcpServers: z.array(z.string()),
    subagents: z.array(z.string()),
    models: z.array(z.string()),
    tools: z.array(z.string()),
    error: z.string().nullable(),
  }),
});

export const workflowDraftRpc = defineRpc({
  name: "wf.draft",
  input: z.object({ description: z.string().min(1), cwd: z.string().optional(), model: z.string().optional() }),
  output: z.object({ workflow: WorkflowJsonSchema, problems: z.array(z.string()) }),
});

// Runs ----------------------------------------------------------------------------------------

export const runsListRpc = defineRpc({
  name: "runs.list",
  input: z.object({
    cwd: z.string().optional(),
    workflow: z.string().optional(),
    limit: z.number().int().positive().optional(),
  }),
  output: z.object({ runs: z.array(RunSummarySchema) }),
});

export const runGetRpc = defineRpc({
  name: "runs.get",
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ run: RunDetailSchema }),
});

export const runOutputRpc = defineRpc({
  name: "runs.output",
  input: z.object({ id: z.string().min(1), step: z.number().int().nonnegative(), limit: z.number().int().positive().optional() }),
  output: z.object({ entries: z.array(OutputEntrySchema), total: z.number() }),
});

export const runFilesRpc = defineRpc({
  name: "runs.files",
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ memory: z.string(), runnerLog: z.string() }),
});

export const runStartRpc = defineRpc({
  name: "runs.start",
  input: z.object({
    /** A saved workflow by name, or `workflow` for an unsaved definition. */
    name: z.string().optional(),
    source: ScopeArg.optional(),
    /** Where a project workflow is saved, when it is not `cwd`, such as a worktree's main checkout. */
    definitionCwd: z.string().optional(),
    workflow: WorkflowJsonSchema.optional(),
    cwd: z.string().min(1),
    inputs: z.record(z.string(), z.string()),
    /** Choices for `ask` models: `-1` for the workflow default, else the step index; null inherits. */
    models: z.record(z.string(), z.string().nullable()).optional(),
    background: z.boolean().optional(),
    /** The Paseo agent whose timeline gets the run card. */
    agentId: z.string().optional(),
    origin: z.enum(["user", "agent"]).optional(),
  }),
  output: z.object({ id: z.string() }),
});

export const RUN_ACTIONS = ["stop", "skip", "approve", "background", "foreground", "resume", "delete"] as const;
export type RunAction = (typeof RUN_ACTIONS)[number];

export const runControlRpc = defineRpc({
  name: "runs.control",
  input: z.object({
    id: z.string().min(1),
    action: z.enum(RUN_ACTIONS),
    decision: z.enum(DECISIONS).optional(),
  }),
  output: z.object({ message: z.string() }),
});

export const runSteerRpc = defineRpc({
  name: "runs.steer",
  input: z.object({ id: z.string().min(1), message: z.string().min(1) }),
  output: z.object({ message: z.string() }),
});

// Timeline ------------------------------------------------------------------------------------

export const RUN_CARD_KIND = "workflow-run";
export const RUN_CARD_VERSION = 1;
export const RunCardSchema = z.object({ runId: z.string(), workflow: z.string() });
export type RunCard = z.infer<typeof RunCardSchema>;

// Extension commands and config files ------------------------------------------------------------

export const ExtensionCommandSchema = z.object({
  name: z.string(),
  description: z.string(),
  /** The extension reference, such as `native:@pi-rust-extensions/deferred/deferred`. */
  extension: z.string(),
});
export type ExtensionCommand = z.infer<typeof ExtensionCommandSchema>;

export const extensionCommandsRpc = defineRpc({
  name: "ext.commands",
  input: z.object({ cwd: z.string().optional(), refresh: z.boolean().optional() }),
  output: z.object({ commands: z.array(ExtensionCommandSchema), error: z.string().nullable() }),
});

const CommandNoticeSchema = z.object({ level: z.string(), text: z.string() });

export const ExtensionCommandResultSchema = z.object({
  /** pi's answer: `handled` when an extension ran the command. */
  disposition: z.string(),
  /** The command started an agent turn; the plugin stops it, since nobody watches this session. */
  agentInvoked: z.boolean(),
  output: z.array(CommandNoticeSchema),
  /** The command asked a question that needs pi's UI. */
  neededUi: z.boolean(),
});
export type ExtensionCommandResult = z.infer<typeof ExtensionCommandResultSchema>;

const ExtensionCommandInput = z.object({ cwd: z.string().optional(), command: z.string().min(1), args: z.string() });

/** Runs a command and cancels its dialogs. */
export const extensionCommandRunRpc = defineRpc({
  name: "ext.command.run",
  input: ExtensionCommandInput,
  output: ExtensionCommandResultSchema,
});

/** A dialog an extension command opened, as pi's `extension_ui_request` describes it. */
export const CommandDialogSchema = z.object({
  id: z.string(),
  method: z.enum(["select", "confirm", "input", "editor"]),
  title: z.string(),
  /** The question of a confirm. */
  message: z.string().nullable(),
  /** The choices of a select. */
  options: z.array(z.string()),
  placeholder: z.string().nullable(),
  prefill: z.string().nullable(),
  /** An input whose text should not show, such as a key. */
  secret: z.boolean(),
  /** Milliseconds until pi stops waiting and the command goes on without an answer; null when it waits. */
  timeoutMs: z.number().nullable(),
});
export type CommandDialog = z.infer<typeof CommandDialogSchema>;

/** Where an interactive command is: waiting on a dialog, with its output so far, or done. */
export const CommandStepSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("waiting"), session: z.string(), dialog: CommandDialogSchema, output: z.array(CommandNoticeSchema) }),
  z.object({ status: z.literal("done"), result: ExtensionCommandResultSchema }),
]);
export type CommandStep = z.infer<typeof CommandStepSchema>;

/** Runs a command in a pi that stays up while the command waits on a dialog. */
export const extensionCommandStartRpc = defineRpc({
  name: "ext.command.start",
  input: ExtensionCommandInput,
  output: CommandStepSchema,
});

export const CommandAnswerSchema = z.union([z.object({ value: z.string() }), z.object({ confirmed: z.boolean() }), z.object({ cancelled: z.literal(true) })]);
export type CommandAnswer = z.infer<typeof CommandAnswerSchema>;

/** Answers the waiting dialog; an answer to a dialog pi gave up on is dropped. */
export const extensionCommandAnswerRpc = defineRpc({
  name: "ext.command.answer",
  input: z.object({ session: z.string(), dialog: z.string(), answer: CommandAnswerSchema }),
  output: CommandStepSchema,
});

/** Stops an interactive command and its pi. */
export const extensionCommandStopRpc = defineRpc({
  name: "ext.command.stop",
  input: z.object({ session: z.string() }),
  output: z.object({ stopped: z.boolean() }),
});

export const extensionConfigReadRpc = defineRpc({
  name: "ext.config.read",
  input: z.object({ name: z.string().min(1), cwd: z.string().optional() }),
  output: z.object({
    files: z.array(z.object({ scope: ScopeArg, path: z.string(), exists: z.boolean(), text: z.string(), inheritedFrom: z.string().optional() })),
  }),
});

export const extensionConfigWriteRpc = defineRpc({
  name: "ext.config.write",
  input: z.object({ name: z.string().min(1), scope: ScopeArg, cwd: z.string().optional(), text: z.string() }),
  output: z.object({ path: z.string() }),
});

/** The docs page of a marketplace extension. */
export function extensionDocsUrl(name: string): string {
  return `https://github.com/yannelli/pi-rust-extensions/tree/main/extensions/${encodeURIComponent(name)}#readme`;
}
