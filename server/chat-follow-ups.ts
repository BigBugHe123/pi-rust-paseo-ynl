import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { FOLLOW_UP_DIR, FOLLOW_UP_TURN, STEERING_DIR, FollowUpId, FollowUpMessage, type PendingDelivery } from "../shared/chat-follow-ups";
import { listDir, readJson, readText, writeAtomic } from "./fsutil";

let lastTimestamp = 0;

function pendingDirectory(directory: string, delivery: PendingDelivery) {
  return path.join(directory, delivery === "steer" ? STEERING_DIR : FOLLOW_UP_DIR);
}

async function readPending(directory: string, delivery: PendingDelivery) {
  const queue = pendingDirectory(directory, delivery);
  const files = (await listDir(queue)).filter((name) => name.endsWith(".json") && FollowUpId.safeParse(name.slice(0, -5)).success);
  const messages = await Promise.all(files.sort().map(async (file) => {
    const message = FollowUpMessage.safeParse(await readJson(path.join(queue, file)));
    return message.success ? [{ ...message.data, delivery }] : [];
  }));
  return messages.flat();
}

export async function listFollowUps(directory: string) {
  const queues = await Promise.all([readPending(directory, "followUp"), readPending(directory, "steer")]);
  return queues.flat().sort((left, right) => left.id.localeCompare(right.id));
}

export async function addFollowUp(directory: string, text: string, delivery: PendingDelivery) {
  const turnFile = path.join(directory, FOLLOW_UP_TURN);
  const turn = await readText(turnFile);
  if (!turn) return { added: false };

  lastTimestamp = Math.max(Date.now(), lastTimestamp + 1);
  const id = `${lastTimestamp}-${randomUUID()}`;
  await writeAtomic(path.join(pendingDirectory(directory, delivery), `${id}.json`), JSON.stringify({ id, text }));
  if (await readText(turnFile) === turn) return { added: true, id };

  // Pi closes admission before taking pending input. If it already took this one, it owns delivery.
  const { removed } = await removeFollowUp(directory, id, delivery);
  return removed ? { added: false } : { added: true, id };
}

export async function removeFollowUp(directory: string, id: string, delivery: PendingDelivery) {
  try {
    await unlink(path.join(pendingDirectory(directory, delivery), `${id}.json`));
    return { removed: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { removed: false };
    throw error;
  }
}
