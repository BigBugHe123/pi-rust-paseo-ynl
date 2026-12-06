import { useRef, useState } from "react";
import { useAgent, useComposer, usePaseo, useRpc, type PluginHostProps } from "@getpaseo/plugin/client";
import { Action, Modal, ScrollView, Select, SettingsCard, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { addFollowUpRpc, listFollowUpsRpc, removeFollowUpRpc, type PendingDelivery } from "../shared/chat-follow-ups";
import {
  CHAT_AGENT_ID,
  CHAT_TOOL_POLICY,
  chatToolDefaultsRpc,
  chatToolPolicyRpc,
  type ChatToolPolicy,
  readChatToolPolicy,
} from "../shared/chat-policy";
import { PI_PERMISSION_MODES, type PiPermissionMode } from "../shared/contracts";
import { getAgentComposer } from "./host";
import { usePiTranslation, type PiMessageKey } from "./messages";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, IconButton, Txt, UiProvider } from "./ui";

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
  followUp: { icon: "ListPlus", title: "piChatFollowUpText", tone: "accent", variant: "secondary" },
  steer: { icon: "CornerDownRight", title: "piChatSteerText", tone: "warning", variant: "warning" },
} as const;

export function ChatSendControl({ theme, layout }: PluginHostProps) {
  const composer = useComposer();
  const id = agentIdForComposer(composer);
  if (composer.agent.provider !== "pi" || !id) return null;
  return (
    <UiProvider theme={theme} compact={layout.compact}>
      <SendOptions key={id} id={id} compact={layout.compact} />
    </UiProvider>
  );
}

type SendDelivery = PendingDelivery | "queue";

function SendOptions({ id, compact }: { id: string; compact: boolean }) {
  const [activeDelivery, setActiveDelivery] = useState<SendDelivery | null>(null);
  const { t } = usePiTranslation();
  const paseo = usePaseo();
  const toast = useToast();
  const composer = useComposer();
  const submitting = useRef(false);
  const pending = useRpcMutation(addFollowUpRpc, {
    invalidates: [listFollowUpsRpc.name],
    toastErrors: false,
  });
  const hasDraft = Boolean(composer.prompt.trim());

  async function send(delivery: SendDelivery) {
    const text = getAgentComposer(id)?.prompt;
    if (submitting.current || !text?.trim()) return;
    submitting.current = true;
    setActiveDelivery(delivery);
    try {
      if (delivery === "queue") {
        await paseo.agents.ref(id).send(text, { activeTurnBehavior: "queue" });
      } else {
        const result = await pending.mutateAsync({ agentId: id, text, delivery });
        if (!result.added) {
          toast.error(t(delivery === "steer" ? "piChatSteerUnavailable" : "piChatFollowUpUnavailable"));
          return;
        }
      }
      const current = getAgentComposer(id);
      if (current?.prompt === text) current.setPrompt("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      submitting.current = false;
      setActiveDelivery(null);
    }
  }

  if (!hasDraft) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", flexShrink: 1, minWidth: 0, alignItems: "center", gap: 4 }}>
      {(["queue", "followUp", "steer"] as const).map((delivery) => {
        const action = delivery === "queue"
          ? { icon: "ListEnd", title: "piChatQueueText", variant: "outline" } as const
          : SEND_ACTIONS[delivery];
        return (
          <Button
            key={delivery}
            icon={compact ? undefined : action.icon}
            label={t(action.title)}
            variant={action.variant}
            small
            busy={activeDelivery === delivery}
            disabled={activeDelivery !== null}
            onPress={() => void send(delivery)}
          />
        );
      })}
    </View>
  );
}

export function ChatPendingMessages({ theme, layout }: PluginHostProps) {
  const composer = useComposer();
  const id = agentIdForComposer(composer);
  if (composer.agent.provider !== "pi" || !id) return null;
  return (
    <UiProvider theme={theme} compact={layout.compact}>
      <PendingMessages key={id} id={id} compact={layout.compact} />
    </UiProvider>
  );
}

function PendingMessages({ id, compact }: { id: string; compact: boolean }) {
  const { t } = usePiTranslation();
  const toast = useToast();
  const running = useAgent(id, (agent) => agent.status === "running");
  const pending = useRpcQuery(listFollowUpsRpc, { agentId: id }, {
    refetchInterval: (query) => running || query.state.data?.length ? 500 : false,
  });
  const remove = useRpcMutation(removeFollowUpRpc, {
    invalidates: [listFollowUpsRpc.name],
    onSuccess: ({ removed }) => { if (!removed) toast.error(t("piChatPendingMessageGone")); },
  });
  const messages = pending.data ?? [];
  if (!messages.length) return null;

  return (
    <View style={{ flexShrink: 1000, minHeight: 0, maxHeight: compact ? 136 : 216 }}>
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        <View role="list" aria-label={t("piChatPendingMessages")} style={{ gap: 6 }}>
          {messages.map(({ id: messageId, text, delivery }) => {
            const action = SEND_ACTIONS[delivery];
            return (
              <View key={messageId} role="listitem" testID={`pi-pending-${delivery}`}>
                <Card style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 3 }}>
                  <Badge label={t(action.title)} tone={action.tone} icon={action.icon} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Txt size="sm" numberOfLines={2}>{text}</Txt>
                  </View>
                  <IconButton
                    icon="Trash2"
                    tone="danger"
                    label={t("piChatRemovePendingMessage", { type: t(action.title) })}
                    disabled={remove.isPending}
                    onPress={() => remove.mutate({ agentId: id, id: messageId, delivery })}
                  />
                </Card>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
