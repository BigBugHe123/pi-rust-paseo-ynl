import { useEffect, useRef, useState } from "react";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { useAgent, useComposer, usePaseo, useRpc, type PluginHostProps } from "@getpaseo/plugin/client";
import { Action, Modal, ScrollView, Select, SettingsCard, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { useMutationState } from "@tanstack/react-query";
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
import { usePiTranslation, type PiMessageKey } from "./messages";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, IconButton, Stack, Txt, UiProvider } from "./ui";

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
  const [open, setOpen] = useState(false);
  const [activeDelivery, setActiveDelivery] = useState<SendDelivery | null>(null);
  const { t } = usePiTranslation();
  const paseo = usePaseo();
  const toast = useToast();
  const composer = useComposer();
  const latest = useRef(composer);
  latest.current = composer;
  const submitting = useRef(false);
  const pending = useRpcMutation(addFollowUpRpc, { invalidates: [listFollowUpsRpc.name] });
  const running = useAgent(id, (agent) => agent.status === "running");
  const hasDraft = Boolean(composer.prompt.trim());

  async function send(delivery: SendDelivery) {
    const text = latest.current.prompt;
    if (!running || submitting.current || !text.trim()) return;
    submitting.current = true;
    setActiveDelivery(delivery);
    try {
      if (delivery === "queue") {
        await paseo.agents.ref(id).send(text, { activeTurnBehavior: "queue" });
      } else {
        const result = await pending.mutateAsync({ agentId: id, text, delivery });
        if (!result.added) {
          toast.error(t(result.reason === "runtime" ? "piChatSteerRuntimeUnavailable" :
            delivery === "steer" ? "piChatSteerUnavailable" : "piChatFollowUpUnavailable"));
          return;
        }
      }
      if (latest.current.prompt === text) latest.current.setPrompt("");
    } catch (error) {
      if (delivery === "queue") toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      submitting.current = false;
      setActiveDelivery(null);
    }
  }

  return (
    <>
      {running && hasDraft ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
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
      ) : null}
      <Action icon="Clock" title={t("piChatPendingMessages")} onPress={() => setOpen(true)} />
      <Modal title={t("piChatPendingMessages")} open={open} onOpenChange={setOpen}>
        <Modal.Content>
          {open ? <PendingMessages id={id} compact={compact} /> : null}
        </Modal.Content>
      </Modal>
    </>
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
  const attempts = useMutationState({
    filters: { mutationKey: [addFollowUpRpc.name], exact: true },
    select: (mutation) => ({
      // This key belongs to addFollowUpRpc and its input and output schemas.
      input: mutation.state.variables as RpcInput<typeof addFollowUpRpc> | undefined,
      result: mutation.state.data as RpcOutput<typeof addFollowUpRpc> | undefined,
      status: mutation.state.status,
      submittedAt: mutation.state.submittedAt,
    }),
  });
  const recent = attempts.findLast(({ input }) => input?.agentId === id && input.delivery === "steer");
  const messages = pending.data ?? [];
  const [hiddenReceipt, setHiddenReceipt] = useState<number>();
  const acknowledged = recent?.status === "success" && recent.result?.added;
  const settled = recent?.status === "success" || recent?.status === "error";
  const receiptId = settled ? recent.submittedAt : undefined;
  const receiptLabel = recent?.status === "pending" ? "piChatSteerSubmitting"
    : acknowledged ? "piChatSteerAccepted"
    : recent?.result?.reason === "runtime" ? "piChatSteerRuntimeUnavailable"
    : "piChatSteerUnavailable";
  useEffect(() => {
    if (receiptId === undefined) return;
    const timer = setTimeout(() => setHiddenReceipt(receiptId), 6000);
    return () => clearTimeout(timer);
  }, [receiptId]);
  const showReceipt =
    Boolean(recent?.input && (recent.status === "pending" || (settled && hiddenReceipt !== receiptId))) &&
    !messages.some((message) => message.id === recent?.result?.id);
  if (!messages.length && !showReceipt) {
    return <Txt size="sm" tone="muted">{t(pending.isLoading ? "piChatPendingLoading" : pending.isError ? "piChatPendingLoadFailed" : "piChatNoFollowUps")}</Txt>;
  }

  return (
    <View testID="pi-pending-messages" style={{ flexShrink: 1000, minHeight: 0, maxHeight: compact ? 136 : 216 }}>
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        <Stack gap={6}>
          {showReceipt && recent?.input ? (
            <Card style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
              <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Badge
                  label={t(settled && !acknowledged ? "piChatSteerFailed" : receiptLabel)}
                  tone={settled && !acknowledged ? "danger" : "warning"}
                  icon={SEND_ACTIONS.steer.icon}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt size="sm" numberOfLines={2}>
                    {settled && !acknowledged ? t(receiptLabel) : recent.input.text}
                  </Txt>
                </View>
              </View>
            </Card>
          ) : null}
          {messages.map(({ id: messageId, text, delivery = "followUp" }) => {
            const action = SEND_ACTIONS[delivery];
            return (
              <Card key={messageId} style={{ paddingHorizontal: 10, paddingVertical: 3 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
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
                </View>
              </Card>
            );
          })}
        </Stack>
      </ScrollView>
    </View>
  );
}
