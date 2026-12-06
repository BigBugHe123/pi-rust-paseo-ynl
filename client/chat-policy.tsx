import { useRef, useState } from "react";
import { useAgent, useComposer, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Action, Modal, Select, SettingsAction, SettingsCard, SettingsRow, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { addFollowUpRpc, listFollowUpsRpc, removeFollowUpRpc } from "../shared/chat-follow-ups";
import {
  CHAT_AGENT_ID,
  CHAT_TOOL_POLICY,
  chatToolDefaultsRpc,
  chatToolPolicyRpc,
  type ChatToolPolicy,
  readChatToolPolicy,
} from "../shared/chat-policy";
import { PI_PERMISSION_MODES, type PiPermissionMode } from "../shared/contracts";
import { usePiTranslation, type PiMessageKey } from "./messages";
import { useRpcMutation, useRpcQuery } from "./queries";

const PERMISSIONS: Record<PiPermissionMode, PiMessageKey> = {
  auto: "piApprovalAuto",
  ask: "piApprovalAsk",
  bypass: "piApprovalBypass",
};

const PERMISSION_HINTS: Record<PiPermissionMode, PiMessageKey> = {
  auto: "piChatApprovalAutoHint",
  ask: "piChatApprovalAskHint",
  bypass: "piChatApprovalBypassHint",
};

function agentIdForComposer(composer: ReturnType<typeof useComposer>): string | undefined {
  const id = composer.agent.metadata[CHAT_AGENT_ID];
  return composer.context === "agent" && typeof id === "string" ? id : undefined;
}

function useChatPolicy() {
  const composer = useComposer();
  const agentId = agentIdForComposer(composer);
  const isPi = composer.agent.provider === "pi";
  const read = useRpcQuery(chatToolDefaultsRpc, { agentId }, { enabled: isPi, staleTime: 1000 });
  const update = useRpc(chatToolPolicyRpc);
  const overrides = readChatToolPolicy(composer.agent.metadata[CHAT_TOOL_POLICY]);
  async function setPolicy(patch: ChatToolPolicy) {
    if (agentId) {
      await update({ agentId, patch });
      return;
    }
    // Draft metadata is carried into agent.open.before when the first message creates the session.
    const current = readChatToolPolicy(composer.agent.metadata[CHAT_TOOL_POLICY]);
    await composer.setMetadata({
      [CHAT_TOOL_POLICY]: { ...current, ...patch, tools: { ...current.tools, ...patch.tools } },
    });
  }
  return { isPi, read, overrides, setPolicy };
}

export function ChatToolsControl() {
  const { t } = usePiTranslation();
  const { isPi, read, overrides, setPolicy } = useChatPolicy();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  if (!isPi) return null;
  const defaults = read.data;
  const isEnabled = (tool: NonNullable<typeof defaults>["available"][number]) =>
    overrides.tools?.[tool] ?? defaults?.selected.includes(tool) ?? false;
  const count = defaults?.available.filter(isEnabled).length;
  return (
    <>
      <Action
        icon="ListChecks"
        title={count === undefined ? t("piChatToolsTitle") : t("piChatToolsCount", { count })}
        disabled={!defaults}
        onPress={() => {
          setOpen(true);
          void read.refetch();
        }}
      />
      <Modal title={t("piChatToolsTitle")} open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <SettingsCard>
            {defaults?.available.map((tool) => (
              <SettingsSwitch
                key={tool}
                label={tool}
                testID={`pi-chat-tool-${tool}`}
                value={isEnabled(tool)}
                disabled={saving}
                onValueChange={async (enabled) => {
                  setSaving(true);
                  try {
                    await setPolicy({ tools: { [tool]: enabled } });
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : String(error));
                  } finally {
                    setSaving(false);
                  }
                }}
              />
            ))}
          </SettingsCard>
        </Modal.Content>
      </Modal>
    </>
  );
}

export function ChatPermissionControl() {
  const { t } = usePiTranslation();
  const { isPi, read, overrides, setPolicy } = useChatPolicy();
  if (!isPi) return null;
  return (
    <Select<PiPermissionMode>
      title={t("piChatPermission")}
      icon="Shield"
      disabled={!read.data}
      value={overrides.permissionMode ?? read.data?.permissionMode ?? "auto"}
      options={PI_PERMISSION_MODES.map((value) => ({
        value,
        label: t(PERMISSIONS[value]),
        description: t(PERMISSION_HINTS[value]),
      }))}
      onValueChange={({ value }) => setPolicy({ permissionMode: value })}
    />
  );
}

const SEND_ACTIONS = {
  steer: { icon: "CornerDownRight", title: "piChatSteerText" },
  followUp: { icon: "ListPlus", title: "piChatFollowUpText" },
  queue: { icon: "Clock", title: "piChatQueueText" },
} as const;

type SendBehavior = keyof typeof SEND_ACTIONS;

function ChatContinuedSend({ behavior }: { behavior: SendBehavior }) {
  const composer = useComposer();
  const id = agentIdForComposer(composer);
  return composer.agent.provider === "pi" && id ? <ContinuedSend id={id} behavior={behavior} /> : null;
}

function ContinuedSend({ id, behavior }: { id: string; behavior: SendBehavior }) {
  const { t } = usePiTranslation();
  const paseo = usePaseo();
  const composer = useComposer();
  const latest = useRef(composer);
  latest.current = composer;
  const append = useRpcMutation(addFollowUpRpc, { invalidates: [listFollowUpsRpc.name], toastErrors: false });
  const running = useAgent(id, (agent) => agent.status === "running");
  const defaults = useRpcQuery(chatToolDefaultsRpc, { agentId: id }, { enabled: behavior === "followUp" && running === true });
  if (!running || (behavior === "followUp" && !defaults.data?.followUps)) return null;
  const { icon, title } = SEND_ACTIONS[behavior];
  return (
    <Action
      icon={icon}
      title={t(title)}
      disabled={!composer.prompt.trim()}
      onPress={async () => {
        const text = latest.current.prompt;
        if (!text.trim()) return;
        if (behavior === "followUp") {
          const result = await append.mutateAsync({ agentId: id, text });
          if (!result.added) throw new Error(t("piChatFollowUpUnavailable"));
        } else {
          await paseo.agents.ref(id).send(text, { activeTurnBehavior: behavior });
        }
        if (latest.current.prompt === text) latest.current.setPrompt("");
      }}
    />
  );
}

export function ChatSteerControl() {
  return <ChatContinuedSend behavior="steer" />;
}

export function ChatFollowUpControl() {
  return <ChatContinuedSend behavior="followUp" />;
}

export function ChatQueueControl() {
  return <ChatContinuedSend behavior="queue" />;
}

export function ChatPendingFollowUpsControl() {
  const composer = useComposer();
  const id = agentIdForComposer(composer);
  return composer.agent.provider === "pi" && id ? <PendingFollowUps id={id} /> : null;
}

function PendingFollowUps({ id }: { id: string }) {
  const { t } = usePiTranslation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const running = useAgent(id, (agent) => agent.status === "running");
  const pending = useRpcQuery(listFollowUpsRpc, { agentId: id }, {
    refetchInterval: (query) => running || open || query.state.data?.length ? 750 : false,
  });
  const remove = useRpcMutation(removeFollowUpRpc, {
    invalidates: [listFollowUpsRpc.name],
    onSuccess: ({ removed }) => { if (!removed) toast.error(t("piChatFollowUpNoLongerPending")); },
  });
  const messages = pending.data ?? [];
  if (!messages.length && !open) return null;
  return (
    <>
      {messages.length ? (
        <Action icon="List" title={t("piChatPendingFollowUps", { count: messages.length })} onPress={() => setOpen(true)} />
      ) : null}
      <Modal title={t("piChatPendingFollowUps", { count: messages.length })} open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <SettingsCard>
            {messages.length ? messages.map(({ id: messageId, text }) => (
              <SettingsAction
                key={messageId}
                label={text}
                actionLabel={t("piChatRemoveFollowUp")}
                disabled={remove.isPending}
                onPress={() => remove.mutate({ agentId: id, id: messageId })}
              />
            )) : <SettingsRow label={t("piChatNoFollowUps")} />}
          </SettingsCard>
        </Modal.Content>
      </Modal>
    </>
  );
}
