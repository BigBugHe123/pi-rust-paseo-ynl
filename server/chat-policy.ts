import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import type { PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { FOLLOW_UP_TURN, type PendingDelivery } from "../shared/chat-follow-ups";
import {
  CHAT_AGENT_ID,
  CHAT_TOOL_POLICY,
  ChatToolDefaultsSchema,
  type ChatToolPolicy,
  type chatToolPolicyRpc,
  readChatToolPolicy,
} from "../shared/chat-policy";
import { chatPolicyExtensionSource, chatPolicyLauncherSource } from "./chat-policy-extension";
import { addFollowUp, listFollowUps, removeFollowUp } from "./chat-follow-ups";
import { readDefaultTools } from "./default-tools";
import { readJson, writeAtomic } from "./fsutil";
import type { PaseoApi } from "./paseo";
import { expandHome } from "./pi";
import { currentSettings } from "./settings";

export class ChatToolPolicyRuntime {
  // Running Pi processes keep using this directory across plugin reloads.
  private readonly root = path.resolve(expandHome(process.env.PASEO_HOME || "~/.paseo"), "pi-rust", "chat");
  private readonly launcher = path.join(this.root, "launch.mjs");
  private readonly extension = path.join(this.root, "tool-policy.mjs");
  private readonly writes = new Map<string, Promise<unknown>>();
  private scripts: Promise<void> | undefined;

  async open(request: PluginSessionOpenRequest, paseo: PaseoApi): Promise<PluginSessionOpenRequest> {
    if (request.provider !== "pi" || request.background || request.purpose === "history") return request;
    this.scripts ??= this.writeScripts().catch((error) => {
      this.scripts = undefined;
      throw error;
    });
    await this.scripts;
    await rm(path.join(this.directory(request.agentId), FOLLOW_UP_TURN), { force: true });
    await this.writePolicy(request.agentId, readChatToolPolicy(request.metadata[CHAT_TOOL_POLICY]));
    if (request.metadata[CHAT_AGENT_ID] !== request.agentId) {
      // Metadata writes wait for the open hook to finish.
      void paseo.agents.ref(request.agentId).setMetadata({ [CHAT_AGENT_ID]: request.agentId })
        .catch((error) => console.error("Could not identify the Pi chat:", error));
    }
    // Paseo strips Electron runtime flags from the launched session environment.
    const nodeCommand: [string, ...string[]] = process.versions.electron && process.platform !== "win32"
      ? ["/usr/bin/env", "ELECTRON_RUN_AS_NODE=1", process.execPath]
      : [process.execPath];
    return {
      ...request,
      wrap: [
        ...(request.wrap ?? []),
        ...nodeCommand,
        this.launcher,
        this.extension,
        this.directory(request.agentId),
        currentSettings().permissionMode,
      ],
    };
  }

  async defaults(agentId: string | undefined) {
    if (agentId) {
      const result = ChatToolDefaultsSchema.safeParse(await readJson(path.join(this.directory(agentId), "defaults.json")));
      if (result.success) return result.data;
    }
    const { available, selected } = await readDefaultTools({});
    return { available, selected, permissionMode: currentSettings().permissionMode };
  }

  async update({ agentId, patch }: RpcInput<typeof chatToolPolicyRpc>, paseo: PaseoApi): Promise<ChatToolPolicy> {
    const prior = this.writes.get(agentId) ?? Promise.resolve();
    const pending = prior.catch(() => {}).then(async () => {
      const ref = paseo.agents.ref(agentId);
      await ref.refresh();
      const agent = ref.current();
      if (agent?.provider !== "pi") throw new Error("This chat is not a Pi session");
      if (agent.status === "running") throw new Error("Wait until Pi finishes the current response");
      const saved = agent.metadata?.[CHAT_TOOL_POLICY] ?? null;
      const previous = readChatToolPolicy(saved);
      const next = { ...previous, ...patch, tools: { ...previous.tools, ...patch.tools } };
      await ref.setMetadata({ [CHAT_TOOL_POLICY]: next });
      try {
        await this.writePolicy(agentId, next);
      } catch (error) {
        await ref.setMetadata({ [CHAT_TOOL_POLICY]: saved });
        throw error;
      }
      return next;
    });
    this.writes.set(agentId, pending);
    try {
      return await pending;
    } finally {
      if (this.writes.get(agentId) === pending) this.writes.delete(agentId);
    }
  }

  async archive(agentId: string): Promise<void> {
    await rm(this.directory(agentId), { recursive: true, force: true });
  }

  async followUps(agentId: string) {
    return listFollowUps(this.directory(agentId));
  }

  async addFollowUp(agentId: string, text: string, delivery: PendingDelivery, paseo: PaseoApi) {
    const directory = this.directory(agentId);
    const ref = paseo.agents.ref(agentId);
    await ref.refresh();
    const agent = ref.current();
    if (agent?.provider !== "pi" || agent.status !== "running") return { added: false };
    return addFollowUp(directory, text, delivery);
  }

  async removeFollowUp(agentId: string, id: string, delivery: PendingDelivery) {
    return removeFollowUp(this.directory(agentId), id, delivery);
  }

  private async writeScripts(): Promise<void> {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    await Promise.all([
      writeAtomic(this.launcher, chatPolicyLauncherSource),
      writeAtomic(this.extension, chatPolicyExtensionSource),
    ]);
  }

  private directory(id: string): string {
    return path.join(this.root, createHash("sha256").update(id).digest("hex"));
  }

  private async writePolicy(agentId: string, policy: ChatToolPolicy): Promise<void> {
    const directory = this.directory(agentId);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    await writeAtomic(path.join(directory, "policy.json"), JSON.stringify(policy));
  }
}
