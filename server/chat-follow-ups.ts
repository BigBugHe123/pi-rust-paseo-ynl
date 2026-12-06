import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { FOLLOW_UP_DIR, FOLLOW_UP_TURN, FollowUpId, FollowUpMessage } from "../shared/chat-follow-ups";
import { listDir, readJson, readText, writeAtomic } from "./fsutil";

let lastTimestamp = 0;

export async function listFollowUps(directory: string) {
  const queue = path.join(directory, FOLLOW_UP_DIR);
  const files = (await listDir(queue)).filter((name) => name.endsWith(".json") && FollowUpId.safeParse(name.slice(0, -5)).success);
  const messages = await Promise.all(files.sort().map(async (file) => {
    const message = FollowUpMessage.safeParse(await readJson(path.join(queue, file)));
    return message.success ? [message.data] : [];
  }));
  return messages.flat();
}

export async function addFollowUp(directory: string, text: string) {
  const turnFile = path.join(directory, FOLLOW_UP_TURN);
  const turn = await readText(turnFile);
  if (!turn) return { added: false };

  lastTimestamp = Math.max(Date.now(), lastTimestamp + 1);
  const id = `${lastTimestamp}-${randomUUID()}`;
  await writeAtomic(path.join(directory, FOLLOW_UP_DIR, `${id}.json`), JSON.stringify({ id, text }));
  if (await readText(turnFile) === turn) return { added: true };

  // Pi closes admission before taking pending input. If it already took this one, it owns delivery.
  const { removed } = await removeFollowUp(directory, id);
  return { added: !removed };
}

export async function removeFollowUp(directory: string, id: string) {
  try {
    await unlink(path.join(directory, FOLLOW_UP_DIR, `${id}.json`));
    return { removed: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { removed: false };
    throw error;
  }
}
