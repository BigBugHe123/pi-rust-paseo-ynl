// Plugin settings: where pi lives, and how runs and agent tools behave.
import { usePiTranslation, type PiMessageKey } from "./messages";
import { useQueryClient } from "@tanstack/react-query";
import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import {
  FlatList,
  Icon,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { chatToolDefaultsRpc } from "../shared/chat-policy";
import { AGENT_TOOL_MODES, defaultToolsReadRpc, defaultToolsWriteRpc, modelsRpc, piExecutableReadRpc, piExecutableWriteRpc, PI_PERMISSION_MODES, pluginSettings, type PiBasicTool, type PiPermissionMode, type PluginSettingsValues } from "../shared/contracts";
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
  const savedRunner = settings.status === "ready" ? settings.values.runnerPath : "";
  if (settings.status === "loading") {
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
  const save = (patch: Partial<PluginSettingsValues>) =>
    void settings.save({ ...settings.values, ...patch }, settings.revision);
  return (
    <>
      <UiProvider theme={theme} compact={layout.compact}>
        <SettingsSection title="pi">
          <SettingsCard>
            <PiExecutableSetting />
            <PathSetting
              key={savedRunner}
              label={t("workflowRunner")}
              hint={t("emptyThePiRustExtBinaryOf")}
              placeholder="/path/to/pi-rust-ext"
              value={savedRunner}
              pending={settings.saving}
              error={settings.saveError}
              onSave={(runnerPath) => save({ runnerPath })}
            />
          </SettingsCard>
        </SettingsSection>
        <SessionDefaultsSettings />
      </UiProvider>
      <SettingsSection title={t("workflowRuns")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("runInTheBackgroundByDefault")}
            hint={t("backgroundRunsKeepGoingWhenThePlugin")}
            value={settings.values.defaultBackground}
            disabled={settings.saving}
            onValueChange={(value) => save({ defaultBackground: value })}
          />
          <SettingsSwitch
            label={t("reportRunEndsToTheAgentThat")}
            hint={t("whenAPaseoAgentStartsARun")}
            value={settings.values.reportToAgent}
            disabled={settings.saving}
            onValueChange={(value) => save({ reportToAgent: value })}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t("agentTools")}>
        <SettingsCard>
          <SettingsSelect
            label={t("agentsWithThePiWorkflowsAndPi")}
            hint={t("changesApplyWhenAnAgentSessionOpens")}
            value={settings.values.agentTools}
            disabled={settings.saving}
            options={AGENT_TOOL_MODES.map((mode) => ({ label: t(TOOL_LABELS[mode]), value: mode }))}
            onValueChange={(value) => save({ agentTools: value })}
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

function PathSetting({
  label, hint, placeholder, value, pending, error, onSave,
}: {
  label: string;
  hint: string;
  placeholder: string;
  value: string;
  pending: boolean;
  error?: string | null;
  onSave: (path: string) => void;
}) {
  const { t } = usePiTranslation();
  const [draft, setDraft] = useState(value);
  return (
    <SettingsRow label={label} hint={hint} error={error}>
      <Row gap={8} wrap>
        <Field value={draft} onChangeText={setDraft} placeholder={placeholder} accessibilityLabel={label} />
        <Button label={t("save")} accessibilityLabel={`${t("save")} · ${label}`} variant="outline"
          busy={pending} disabled={pending || draft === value} onPress={() => onSave(draft)} />
      </Row>
    </SettingsRow>
  );
}

function PiExecutableSetting() {
  const { t } = usePiTranslation();
  const queries = useQueryClient();
  const current = useRpcQuery(piExecutableReadRpc, {});
  const save = useRpcMutation(piExecutableWriteRpc, {
    invalidates: ["pi.overview", "pi.doctor", modelsRpc.name, defaultToolsReadRpc.name, "pi.auth.check"],
    onSuccess: ({ command }) => queries.setQueryData([piExecutableReadRpc.name, {}], { command }),
  });
  if (current.error) return <ErrorBox error={current.error} />;
  if (!current.data) return <Spinner />;
  const { command } = current.data;
  return (
    <PathSetting
      key={command}
      label={t("piBinary")}
      hint={t("piExecutableHostHint")}
      placeholder="pi"
      value={command}
      pending={save.isPending}
      error={save.error?.message ?? save.data?.refreshError}
      onSave={(command) => save.mutate({ command })}
    />
  );
}

export function SessionDefaultsSettings() {
  const { t } = usePiTranslation();
  const query = useRpcQuery(defaultToolsReadRpc, {});
  const settings = useSettings(pluginSettings);
  const queries = useQueryClient();
  return (
    <SettingsSection title={t("piSessionDefaults")} testID="pi-default-tools-settings">
      {settings.status === "ready" ? (
        <SettingsCard>
          <SettingsSelect<PiPermissionMode>
            label={t("piDefaultPermission")}
            hint={settings.saveError ?? t("piDefaultPermissionHint")}
            value={settings.values.permissionMode}
            options={PI_PERMISSION_MODES.map((value) => ({ label: t(PERMISSION_LABELS[value]), value }))}
            onValueChange={async (permissionMode) => {
              if (await settings.save({ ...settings.values, permissionMode }, settings.revision)) {
                void queries.invalidateQueries({ queryKey: [chatToolDefaultsRpc.name] });
              }
            }}
            disabled={settings.saving}
            testID="pi-session-default-permission"
          />
        </SettingsCard>
      ) : null}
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
  const models = useRpcQuery(modelsRpc, {}, { staleTime: 5 * 60_000, enabled: open });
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
  const [model, setModel] = useState(defaults.model);
  const [thinking, setThinking] = useState(defaults.thinking);
  const save = useRpcMutation(defaultToolsWriteRpc, {
    invalidates: [defaultToolsReadRpc.name, chatToolDefaultsRpc.name, "pi.settings.read", "pi.overview"],
    success: ({ refreshError }) => refreshError ? t("piDefaultsSavedWithRefreshError", { error: refreshError }) : t("piSessionDefaultsSaved"),
  });

  const toolsChanged = selected.size !== defaults.selected.length || defaults.selected.some((tool) => !selected.has(tool));
  const modelChanged = model?.provider !== defaults.model?.provider || model?.id !== defaults.model?.id;
  const thinkingChanged = thinking !== defaults.thinking;
  const preferencesChanged = modelChanged || thinkingChanged;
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
            })}
          />
        </Row>
      </View>
    </>
  );
}
