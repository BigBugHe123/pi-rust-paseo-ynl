// Plugin settings: where pi lives, and how runs and agent tools behave.
import { usePiTranslation, type PiMessageKey } from "./messages";
import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  FlatList,
  Icon,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { chatToolDefaultsRpc } from "../shared/chat-policy";
import { AGENT_TOOL_MODES, defaultToolsReadRpc, defaultToolsWriteRpc, modelsRpc, PI_PERMISSION_MODES, pluginSettings, syncPiProviderRpc, type PiBasicTool, type PiPermissionMode, type PluginSettingsValues } from "../shared/contracts";
import { THINKING_LEVELS } from "../shared/workflow";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Button, ErrorBox, Field, Row, Spinner, Txt, UiModal, UiProvider, useUi } from "./ui";

const TOOL_LABELS: Record<(typeof AGENT_TOOL_MODES)[number], PiMessageKey> = {
  all: "everyAgent",
  "non-pi": "everyAgentExceptPiAgentsTheyHave",
  off: "noAgent",
};

const PERMISSION_LABELS: Record<PiPermissionMode, PiMessageKey> = {
  auto: "piApprovalAuto",
  ask: "piApprovalAsk",
  bypass: "piApprovalBypass",
};

export function SettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t } = usePiTranslation();
  const settings = useSettings(pluginSettings);
  const syncPiProvider = useRpc(syncPiProviderRpc);
  const [syncing, setSyncing] = useState(false);
  const [syncFailure, setSyncFailure] = useState<{ previousPiPath: string; message: string } | null>(null);
  const [draft, setDraft] = useState<PluginSettingsValues | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  useEffect(() => {
    if (settings.status === "ready" && settings.revision !== revision) {
      setDraft(settings.values);
      setRevision(settings.revision);
    }
  }, [settings.status, settings.status === "ready" ? settings.revision : null]);
  if (settings.status === "loading" || !draft) {
    return <Text style={{ color: theme.colors.foregroundMuted }}>{t("loading")}</Text>;
  }
  if (settings.status === "error" || settings.status === "invalid") {
    return (
      <SettingsSection title={t("settings")}>
        <SettingsCard>
          <SettingsAction label={t("theStoredSettingsCannotBeRead")} hint={settings.error} actionLabel={t("reset")} onPress={() => void settings.reset()} />
        </SettingsCard>
      </SettingsSection>
    );
  }
  const save = (next: PluginSettingsValues) => {
    setDraft(next);
    void settings.save(next, settings.revision);
  };
  const saveText = (key: "piPath" | "agentDir" | "runnerPath") => (text: string) => setDraft({ ...draft, [key]: text });
  const textDirty = draft.piPath !== settings.values.piPath || draft.agentDir !== settings.values.agentDir || draft.runnerPath !== settings.values.runnerPath;
  const savePaths = async () => {
    const previousPiPath = syncFailure?.previousPiPath ?? settings.values.piPath;
    setSyncing(true);
    try {
      if (textDirty && !(await settings.save(draft, settings.revision))) return;
      if (draft.piPath.trim() || previousPiPath.trim()) {
        await syncPiProvider({ piPath: draft.piPath, previousPiPath });
      }
      setSyncFailure(null);
    } catch (error) {
      setSyncFailure({ previousPiPath, message: error instanceof Error ? error.message : String(error) });
    } finally {
      setSyncing(false);
    }
  };
  return (
    <>
      <SettingsSection title="pi">
        <SettingsCard>
          <SettingsInput label={t("piBinary")} hint={t("saveAnExecutablePathToUseIt")} initialValue={draft.piPath} placeholder="/home/me/.local/bin/pi" onChangeText={saveText("piPath")} />
          <SettingsInput label={t("agentDirectory")} hint={t("emptyPiCodingAgentDirThenPi")} initialValue={draft.agentDir} placeholder="~/.pi/agent" onChangeText={saveText("agentDir")} />
          <SettingsInput label={t("workflowRunner")} hint={t("emptyThePiRustExtBinaryOf")} initialValue={draft.runnerPath} placeholder="/path/to/pi-rust-ext" onChangeText={saveText("runnerPath")} />
          <SettingsAction label={t("paths")} hint={settings.saveError ?? syncFailure?.message} actionLabel={settings.saving || syncing ? t("saving") : t("savePaths")} disabled={(!textDirty && !draft.piPath.trim() && !syncFailure) || settings.saving || syncing} onPress={() => void savePaths()} />
        </SettingsCard>
      </SettingsSection>
      <UiProvider theme={theme} compact={layout.compact}>
        <SessionDefaultsSettings />
      </UiProvider>
      <SettingsSection title={t("workflowRuns")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("runInTheBackgroundByDefault")}
            hint={t("backgroundRunsKeepGoingWhenThePlugin")}
            value={draft.defaultBackground}
            onValueChange={(value) => save({ ...draft, defaultBackground: value })}
          />
          <SettingsSwitch
            label={t("reportRunEndsToTheAgentThat")}
            hint={t("whenAPaseoAgentStartsARun")}
            value={draft.reportToAgent}
            onValueChange={(value) => save({ ...draft, reportToAgent: value })}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t("agentTools")}>
        <SettingsCard>
          <SettingsSelect
            label={t("agentsWithThePiWorkflowsAndPi")}
            hint={t("changesApplyWhenAnAgentSessionOpens")}
            value={draft.agentTools}
            options={AGENT_TOOL_MODES.map((mode) => ({ label: t(TOOL_LABELS[mode]), value: mode }))}
            onValueChange={(value) => save({ ...draft, agentTools: value })}
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

export function SessionDefaultsSettings() {
  const { t } = usePiTranslation();
  const query = useRpcQuery(defaultToolsReadRpc, {});
  return (
    <SettingsSection title={t("piSessionDefaults")} testID="pi-default-tools-settings">
      <SettingsCard>
        {query.isError ? (
          <SettingsAction
            label={t("piSessionDefaults")}
            error={query.error.message}
            actionLabel={t("retryDefaultTools")}
            onPress={() => void query.refetch()}
          />
        ) : query.data ? (
          <DefaultToolsFields
            key={JSON.stringify(query.data)}
            defaults={query.data}
            refreshing={query.isFetching}
          />
        ) : (
          <SettingsRow label={t("loading")} />
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

type DefaultModel = RpcOutput<typeof defaultToolsReadRpc>["model"];

function DefaultModelSetting({
  value,
  onChange,
  disabled,
}: {
  value: DefaultModel;
  onChange: (model: DefaultModel) => void;
  disabled: boolean;
}) {
  const { t } = usePiTranslation();
  const { theme } = useUi();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const models = useRpcQuery(modelsRpc, { scope: "chat" }, { staleTime: 5 * 60_000, enabled: open });
  const title = t("defaultModel");
  const automatic = t("piChooseDefaultModelAutomatically");
  const choices = new Map<string, { label: string; model: DefaultModel }>([
    ["automatic", { label: automatic, model: null }],
  ]);
  for (const model of [value, ...(models.data?.models ?? [])]) {
    if (!model) continue;
    const { provider, id } = model;
    const label = provider ? `${provider}/${id}` : id;
    choices.set(JSON.stringify([provider, id]), { label, model: { provider, id } });
  }
  const selectedKey = value ? JSON.stringify([value.provider, value.id]) : "automatic";
  const selectedLabel = choices.get(selectedKey)?.label ?? automatic;
  const query = filter.trim().toLowerCase();
  const options = [...choices].filter(([, { label }]) => label.toLowerCase().includes(query));
  const error = models.error?.message ?? models.data?.error;
  const close = () => {
    setOpen(false);
    setFilter("");
  };
  return (
    <>
      <SettingsRow label={title} testID="pi-session-default-model">
        <Button
          label={selectedLabel}
          accessibilityLabel={`${title} · ${selectedLabel}`}
          variant="outline"
          icon="ChevronsUpDown"
          disabled={disabled}
          onPress={() => setOpen(true)}
        />
      </SettingsRow>
      <UiModal title={title} open={open} onClose={close} scrollable={false}>
        {open ? <Field value={filter} onChangeText={setFilter} placeholder={t("searchModels")} autoFocus /> : null}
        {models.isLoading ? <Spinner /> : null}
        {error ? <ErrorBox error={error} /> : null}
        <FlatList
          data={options}
          keyExtractor={([key]) => key}
          style={{ flex: 1, minHeight: 0 }}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={!models.isLoading && !error ? <Txt tone="muted">{t("noModelsMatch")}</Txt> : null}
          renderItem={({ item: [key, { label, model }] }) => {
            const checked = key === selectedKey;
            return (
              <Pressable
                accessibilityRole="radio"
                aria-checked={checked}
                onPress={() => {
                  onChange(model);
                  close();
                }}
                style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  padding: 10,
                  borderRadius: 8,
                  backgroundColor: checked || hovered || pressed ? theme.colors.surface2 : "transparent",
                })}
              >
                <Txt style={{ flex: 1 }}>{label}</Txt>
                {checked ? <Icon name="Check" size={16} color={theme.colors.accent} /> : null}
              </Pressable>
            );
          }}
        />
      </UiModal>
    </>
  );
}

function DefaultToolsFields({
  defaults,
  refreshing,
}: {
  defaults: RpcOutput<typeof defaultToolsReadRpc>;
  refreshing: boolean;
}) {
  const { t } = usePiTranslation();
  const [selected, setSelected] = useState<ReadonlySet<PiBasicTool>>(() => new Set(defaults.selected));
  const [permissionMode, setPermissionMode] = useState(defaults.permissionMode);
  const [model, setModel] = useState(defaults.model);
  const [thinking, setThinking] = useState(defaults.thinking);
  const save = useRpcMutation(defaultToolsWriteRpc, {
    invalidates: [defaultToolsReadRpc.name, chatToolDefaultsRpc.name, "pi.settings.read", "pi.overview"],
    success: ({ refreshError }) => refreshError ? t("piDefaultsSavedWithRefreshError", { error: refreshError }) : t("piSessionDefaultsSaved"),
  });

  const toolsChanged = selected.size !== defaults.selected.length || defaults.selected.some((tool) => !selected.has(tool));
  const modelChanged = model?.provider !== defaults.model?.provider || model?.id !== defaults.model?.id;
  const permissionChanged = permissionMode !== defaults.permissionMode;
  const thinkingChanged = thinking !== defaults.thinking;
  const preferencesChanged = modelChanged || thinkingChanged || permissionChanged;
  const dirty = !defaults.configured || toolsChanged || preferencesChanged;
  return (
    <>
      <SettingsRow label={t("piDefaultToolsFile")} hint={t("piDefaultToolsHint", { path: defaults.path })} />
      <DefaultModelSetting value={model} onChange={setModel} disabled={save.isPending} />
      <SettingsSelect<(typeof THINKING_LEVELS)[number] | "">
        label={t("piDefaultThinking")}
        value={thinking ?? ""}
        options={[{ label: t("unset"), value: "" }, ...THINKING_LEVELS.map((value) => ({ label: value, value }))]}
        onValueChange={(value) => setThinking(value || null)}
        disabled={save.isPending}
        testID="pi-session-default-thinking"
      />
      <SettingsSelect<PiPermissionMode>
        label={t("piDefaultPermission")}
        hint={t("piDefaultPermissionHint")}
        value={permissionMode}
        options={PI_PERMISSION_MODES.map((value) => ({ label: t(PERMISSION_LABELS[value]), value }))}
        onValueChange={setPermissionMode}
        disabled={save.isPending}
        testID="pi-session-default-permission"
      />
      <SettingsRow label={t("piDefaultTools")} />
      {defaults.available.map((tool) => (
        <SettingsSwitch
          key={tool}
          testID={`pi-default-tool-${tool}`}
          label={tool}
          value={selected.has(tool)}
          disabled={save.isPending}
          onValueChange={(enabled) => setSelected((current) => {
            const next = new Set(current);
            if (enabled) next.add(tool);
            else next.delete(tool);
            return next;
          })}
        />
      ))}
      <View testID="pi-default-tools-save" style={{ padding: 16 }}>
        <Row justify="flex-end">
          {save.error ? <Txt tone="danger" style={{ flex: 1 }}>{save.error.message}</Txt> : null}
          <Button
            label={save.isPending ? t("saving") : t("save")}
            variant="outline"
            disabled={!dirty || save.isPending || refreshing}
            onPress={() => save.mutate({
              path: defaults.path,
              selected: toolsChanged || (!defaults.configured && !preferencesChanged)
                ? defaults.available.filter((tool) => selected.has(tool))
                : undefined,
              model: modelChanged ? model : undefined,
              thinking: thinkingChanged ? thinking : undefined,
              permissionMode: permissionChanged ? permissionMode : undefined,
            })}
          />
        </Row>
      </View>
    </>
  );
}
