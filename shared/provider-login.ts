import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { CUSTOM_MODEL_APIS } from "./contracts";

const httpUrl = z.url({ protocol: /^https?$/ });
export const providerLoginOption = z.object({
  id: z.string().min(1),
  name: z.string(),
  signedIn: z.boolean(),
});
export const providerLoginListRpc = defineRpc({
  name: "pi.provider-login.list",
  input: z.object({}),
  output: z.object({
    providers: z.array(providerLoginOption),
    customModelApis: z.array(z.enum(CUSTOM_MODEL_APIS)),
    presets: z.array(z.object({ id: z.string(), label: z.string(), api: z.enum(CUSTOM_MODEL_APIS), baseUrl: httpUrl })),
  }),
});

export const providerLoginEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("auth_url"), url: httpUrl, instructions: z.string().nullish() }),
  z.object({ type: z.literal("device_code"), verificationUri: httpUrl, userCode: z.string() }),
  z.object({ type: z.literal("info"), message: z.string(), links: z.array(z.object({ url: httpUrl, label: z.string().optional() })).default([]) }),
  z.object({ type: z.literal("progress"), message: z.string() }),
]);
const id = z.uuid();
const session = z.object({
  id,
  state: z.enum(["running", "done", "failed", "cancelled"]),
  events: z.array(providerLoginEvent),
  prompt: z.object({
    id: z.string(),
    title: z.string(),
    placeholder: z.string().optional(),
    secret: z.boolean(),
    options: z.array(z.string()),
    fallback: z.boolean(),
    error: z.string().optional(),
  }).nullable(),
  error: z.string().optional(),
});
export const providerLoginStartRpc = defineRpc({
  name: "pi.provider-login.start", input: z.object({ provider: z.string().min(1).max(200) }).strict(), output: session,
});
export const providerLogoutRpc = defineRpc({
  name: "pi.provider-login.logout",
  input: providerLoginStartRpc.input,
  output: z.object({ refreshError: z.string().optional() }),
});
export const providerLoginStatusRpc = defineRpc({
  name: "pi.provider-login.status", input: z.object({ id }), output: session,
});
export const providerLoginAnswerRpc = defineRpc({
  name: "pi.provider-login.answer", input: z.object({ id, prompt: z.string(), value: z.string().max(16384) }), output: session,
});
export const providerLoginCancelRpc = defineRpc({
  name: "pi.provider-login.cancel", input: z.object({ id }), output: session,
});
