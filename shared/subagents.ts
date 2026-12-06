import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { ScopeArg } from "./contracts";

export const SUBAGENT_THINKING = ["inherit", "off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export const SUBAGENT_PROMPT_MODES = ["append", "replace"] as const;
export const SUBAGENT_EXPOSURES = ["inherit", "direct", "deferred"] as const;
export const SUBAGENT_MAX_TURNS = 0xffffffff;

const toolNames = z.array(z.string().trim().min(1).regex(/^[^,\r\n]+$/));

export const subagentDefinition = z.object({
  name: z.string().trim().regex(/^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/),
  description: z.string().trim().min(1),
  model: z.string().trim().refine((model) => model === "inherit" || /^[^\s/]+\/[^\s]+$/.test(model)),
  thinking: z.enum(SUBAGENT_THINKING),
  tools: toolNames.nullable(),
  disallowedTools: toolNames,
  maxTurns: z.number().int().min(1).max(SUBAGENT_MAX_TURNS).optional(),
  systemPromptMode: z.enum(SUBAGENT_PROMPT_MODES),
  exposure: z.enum(SUBAGENT_EXPOSURES),
  prompt: z.string(),
});

export const subagentCreateRpc = defineRpc({
  name: "subagents.create",
  input: z.object({ scope: ScopeArg, cwd: z.string().optional(), agent: subagentDefinition }),
  output: z.object({ path: z.string() }),
});

export const subagentListRpc = defineRpc({
  name: "subagents.list",
  input: z.object({ cwd: z.string().optional() }),
  output: z.object({
    projectTrusted: z.boolean().nullable(),
    agents: z.array(z.object({
      name: z.string(),
      source: z.enum(["builtin", "global", "project"]),
      path: z.string().nullable(),
    })),
  }),
});
