import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const FOLLOW_UP_DIR = "follow-ups";
export const STEERING_DIR = "steering";
export const FOLLOW_UP_TURN = "follow-up-turn";
export const FOLLOW_UP_ID_PATTERN = /^\d{13}-[\da-f-]{36}$/;

const agentId = z.string().min(1);
export const FollowUpId = z.string().regex(FOLLOW_UP_ID_PATTERN);
const Delivery = z.enum(["followUp", "steer"]);
export type PendingDelivery = z.infer<typeof Delivery>;
export const FollowUpMessage = z.object({
  id: FollowUpId,
  text: z.string().min(1),
});

export const listFollowUpsRpc = defineRpc({
  name: "pi.chat.follow-ups.list",
  input: z.object({ agentId }),
  output: z.array(FollowUpMessage.extend({ delivery: Delivery })),
});

export const addFollowUpRpc = defineRpc({
  name: "pi.chat.follow-ups.add",
  input: z.object({ agentId, text: z.string().trim().min(1), delivery: Delivery }),
  output: z.object({ added: z.boolean() }),
});

export const removeFollowUpRpc = defineRpc({
  name: "pi.chat.follow-ups.remove",
  input: z.object({ agentId, id: FollowUpId, delivery: Delivery }),
  output: z.object({ removed: z.boolean() }),
});
