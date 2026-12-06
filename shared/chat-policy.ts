import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { PI_BASIC_TOOL_NAMES, PI_PERMISSION_MODES } from "./contracts";

export const CHAT_AGENT_ID = "pi-rust.chat.agentId";
export const CHAT_TOOL_POLICY = "pi-rust.chat.policy";

const ToolName = z.enum(PI_BASIC_TOOL_NAMES);
const PermissionMode = z.enum(PI_PERMISSION_MODES);
export const ChatToolPolicySchema = z.object({
  tools: z.partialRecord(ToolName, z.boolean()).optional(),
  permissionMode: PermissionMode.optional(),
});
export type ChatToolPolicy = z.output<typeof ChatToolPolicySchema>;

export const ChatToolDefaultsSchema = z.object({
  available: z.array(ToolName),
  selected: z.array(ToolName),
  permissionMode: PermissionMode,
  followUps: z.literal(true).optional(),
  queuedSteering: z.literal(true).optional(),
});
export type ChatToolDefaults = z.output<typeof ChatToolDefaultsSchema>;

export const chatToolDefaultsRpc = defineRpc({
  name: "pi.chat.defaults",
  input: z.object({ agentId: z.string().min(1).optional() }),
  output: ChatToolDefaultsSchema,
});

export const chatToolPolicyRpc = defineRpc({
  name: "pi.chat.policy",
  input: z.object({ agentId: z.string().min(1), patch: ChatToolPolicySchema }),
  output: ChatToolPolicySchema,
});

export function readChatToolPolicy(value: unknown): ChatToolPolicy {
  const result = ChatToolPolicySchema.safeParse(value);
  return result.success ? result.data : {};
}
