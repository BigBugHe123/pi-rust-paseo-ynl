import { Icon, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, ScrollView } from "react-native";
import {
  addCustomModelRpc,
  configuredModelsRpc,
  CUSTOM_MODEL_APIS,
  CUSTOM_MODEL_DEFAULT_CONTEXT,
  CUSTOM_MODEL_DEFAULT_MAX_TOKENS,
  discoverModelsRpc,
  importModelsRpc,
  modelsRpc,
  type DiscoveredModel,
} from "../shared/contracts";
import { usePiTranslation } from "./messages";
import { enteredHeaders, HeaderFields, type HeaderRow } from "./model-headers";
import {
  ModelCapabilityFields,
  ModelTuningFields,
  modelCost,
  modelThinkingDraft,
  modelThinkingMap,
  type ModelCostDraft,
  type ModelThinkingDraft,
} from "./model-fields";
import { ExistingModels } from "./existing-models";
import { ProviderLogins } from "./provider-login";
import { useRpcMutation, useRpcQuery } from "./queries";
import { providerLoginListRpc } from "../shared/provider-login";
import { Button, Card, Chips, ErrorBox, Field, Row, Spinner, Stack, Txt, useUi } from "./ui";

const emptyModel = {
  id: "",
  name: "",
  contextWindow: String(CUSTOM_MODEL_DEFAULT_CONTEXT),
  maxTokens: String(CUSTOM_MODEL_DEFAULT_MAX_TOKENS),
  reasoning: false,
  imageInput: false,
  cost: {} as ModelCostDraft,
  headers: [] as HeaderRow[],
  thinkingLevelMap: {} as ModelThinkingDraft,
  modelBaseUrl: "",
  modelApi: "" as "" | (typeof CUSTOM_MODEL_APIS)[number],
};

const initial = {
  ...emptyModel,
  provider: "",
  baseUrl: "",
  api: CUSTOM_MODEL_APIS[0] as (typeof CUSTOM_MODEL_APIS)[number],
  apiKey: "",
  providerHeaders: [] as HeaderRow[],
};

const DISCOVERY_PAGE_SIZE = 20;

function discoveredModelFields(model: DiscoveredModel) {
  const contextWindow = model.contextWindow ?? CUSTOM_MODEL_DEFAULT_CONTEXT;
  return {
    ...emptyModel,
    id: model.id,
    name: model.name ?? "",
    contextWindow: String(contextWindow),
    maxTokens: String(Math.min(model.maxTokens ?? CUSTOM_MODEL_DEFAULT_MAX_TOKENS, contextWindow)),
    reasoning: model.reasoning ?? false,
    imageInput: model.imageInput ?? false,
    thinkingLevelMap: modelThinkingDraft(model.thinkingLevelMap),
  };
}

export function ModelSettings() {
  const { t } = usePiTranslation();
  const [tab, setTab] = useState<"existing" | "add" | "subscriptions">("existing");
  return (
    <Stack gap={16}>
      <Chips
        value={tab}
        onChange={setTab}
        options={[
          { value: "existing", label: t("existingModels") },
          { value: "subscriptions", label: t("modelSubscriptions") },
          { value: "add", label: t("addCustomModel") },
        ]}
      />
      {tab === "existing" && <ExistingModels />}
      {tab === "subscriptions" && <ProviderLogins />}
      {tab === "add" && <AddModel />}
    </Stack>
  );
}

function ProviderPresetDropdown({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange(value: string): void;
}) {
  const { t } = usePiTranslation();
  const { theme } = useUi();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const label = t("customModelPresets");
  const selected = options.find((option) => option.value === value);
  const query = search.trim().toLowerCase();
  const matches = options.filter((option) =>
    `${option.label} ${option.value}`.toLowerCase().includes(query),
  );
  const colors = theme.colors;
  return (
    <Stack gap={6}>
      <Txt size="sm" weight="600">{label}</Txt>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        accessibilityValue={{ text: selected?.label }}
        onPress={() => {
          setOpen(!open);
          setSearch("");
        }}
        style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10 }}
      >
        <Row justify="space-between" gap={8}>
          <Txt>{selected?.label ?? t("customModelManual")}</Txt>
          <Icon name={open ? "ChevronUp" : "ChevronDown"} size={16} color={colors.foregroundMuted} />
        </Row>
      </Pressable>
      {open ? (
        <Stack gap={6} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 8 }}>
          <Field value={search} onChangeText={setSearch} placeholder={t("providerSearch")} autoFocus />
          <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {matches.map((option) => (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected: option.value === value }}
                onPress={() => {
                  if (value !== option.value) onChange(option.value);
                  setOpen(false);
                }}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                  backgroundColor: pressed || hovered || option.value === value ? colors.surface2 : undefined,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 6,
                })}
              >
                <Row justify="space-between" gap={8} wrap>
                  <Txt>{option.label}</Txt>
                  {option.value && option.label.toLowerCase() !== option.value.toLowerCase() ? (
                    <Txt size="xs" tone="muted" mono>{option.value}</Txt>
                  ) : null}
                </Row>
              </Pressable>
            ))}
            {!matches.length ? <Txt size="sm" tone="muted">{t("providerNoMatches")}</Txt> : null}
          </ScrollView>
        </Stack>
      ) : null}
    </Stack>
  );
}

function AddModel() {
  const { t } = usePiTranslation();
  const catalog = useRpcQuery(providerLoginListRpc, {}, { staleTime: 60_000 });
  const supportedApis = catalog.data?.customModelApis ?? [];
  const presets = useMemo(
    () => new Map(catalog.data?.presets.map((preset) => [preset.id, preset])),
    [catalog.data],
  );
  const [form, setForm] = useState(initial);
  const [presetProvider, setPresetProvider] = useState("");
  const [remoteFilter, setRemoteFilter] = useState("");
  const [remoteLimit, setRemoteLimit] = useState(DISCOVERY_PAGE_SIZE);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [showProviderHeaders, setShowProviderHeaders] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const add = useRpcMutation(addCustomModelRpc, {
    invalidates: [modelsRpc.name, configuredModelsRpc.name, "pi.auth.check"],
    onSuccess: () => setForm((current) => ({ ...current, ...emptyModel, apiKey: "" })),
  });
  const discovery = useRpcMutation(discoverModelsRpc, { toastErrors: false });
  const importList = useRpcMutation(importModelsRpc, {
    invalidates: [modelsRpc.name, configuredModelsRpc.name, "pi.auth.check"],
  });
  const api = supportedApis.includes(form.api) ? form.api : supportedApis[0];
  const providerHeaders = enteredHeaders(form.providerHeaders);
  const connection = discoverModelsRpc.input.safeParse({
    baseUrl: form.baseUrl,
    api,
    apiKey: form.apiKey,
    providerHeaders,
  });
  const matchesConnection =
    connection.success &&
    discovery.variables &&
    connection.data.baseUrl === discovery.variables.baseUrl &&
    connection.data.api === discovery.variables.api &&
    connection.data.apiKey === discovery.variables.apiKey &&
    JSON.stringify(connection.data.providerHeaders) ===
      JSON.stringify(discovery.variables.providerHeaders);
  const remote = matchesConnection ? discovery.data : undefined;
  const remoteMatches = useMemo(() => {
    const search = remoteFilter.trim().toLowerCase();
    return (remote?.models ?? []).filter(({ id, name }) =>
      `${id} ${name ?? ""}`.toLowerCase().includes(search),
    );
  }, [remote, remoteFilter]);
  const shownModels = remoteMatches.slice(0, remoteLimit);
  const providerId = importModelsRpc.input.shape.provider.safeParse(form.provider);
  const canImport = providerId.success && !importList.isPending && Boolean(remote?.models.length);
  const importDiscovered = (onlySelected: boolean) => {
    if (!remote || !connection.success || !providerId.success) return;
    const models = onlySelected
      ? remote.models.filter(({ id }) => selectedIds.has(id))
      : remote.models;
    if (models.length)
      importList.mutate({
        ...connection.data,
        provider: providerId.data,
        baseUrl: remote.baseUrl,
        models,
      });
  };
  const useDiscoveredModel = (model: DiscoveredModel) => {
    setForm((current) => ({ ...current, ...discoveredModelFields(model) }));
    add.reset();
  };

  const field =
    <K extends keyof typeof initial>(key: K) =>
    (value: (typeof initial)[K]) => {
      setForm((current) => ({ ...current, [key]: value }));
      if (add.isSuccess) add.reset();
    };
  const input = {
    ...form,
    api,
    baseUrl: remote?.baseUrl ?? form.baseUrl,
    providerHeaders,
    contextWindow: Number(form.contextWindow),
    maxTokens: Number(form.maxTokens),
    cost: modelCost(form.cost),
    headers: enteredHeaders(form.headers),
    modelBaseUrl: form.modelBaseUrl.trim() || undefined,
    modelApi: form.modelApi && supportedApis.includes(form.modelApi) ? form.modelApi : undefined,
    thinkingLevelMap: form.reasoning ? modelThinkingMap(form.thinkingLevelMap) : undefined,
  };
  const validated = addCustomModelRpc.input.safeParse(input);
  if (catalog.isPending) return <Spinner label={t("loading")} />;
  if (catalog.error) return <ErrorBox error={catalog.error} />;
  if (!api) return <Txt tone="muted">{t("noCustomModelApis")}</Txt>;
  return (
    <Stack gap={16}>
      <Card>
        <ProviderPresetDropdown
          value={presetProvider}
          onChange={(value) => {
            setPresetProvider(value);
            const selected = presets.get(value);
            setForm(
              selected
                ? { ...initial, provider: value, baseUrl: selected.baseUrl, api: selected.api }
                : initial,
            );
            add.reset();
            discovery.reset();
            setSelectedIds(new Set());
            importList.reset();
          }}
          options={[
            { value: "", label: t("customModelManual") },
            ...[...presets].sort(([, left], [, right]) => left.label.localeCompare(right.label)).map(([value, item]) => ({
              value,
              label: item.label,
            })),
          ]}
        />
      </Card>
      <Card>
        <Txt size="lg" weight="600">
          {t("addCustomModel")}
        </Txt>
        <Field
          label={t("customModelProviderId")}
          value={form.provider}
          onChangeText={field("provider")}
          placeholder="my-provider"
        />
        <Field
          label={t("customModelBaseUrl")}
          value={form.baseUrl}
          onChangeText={field("baseUrl")}
          placeholder="https://example.com/v1"
        />
        <Chips
          label={t("customModelApi")}
          value={api}
          onChange={field("api")}
          options={supportedApis.map((value) => ({ value, label: value }))}
        />
        <Field
          label={t("customModelKey")}
          hint={t("customModelKeyHint")}
          value={form.apiKey}
          onChangeText={field("apiKey")}
          secret
        />
        <Button
          label={t("customModelProviderHeaders")}
          variant="outline"
          onPress={() => setShowProviderHeaders(!showProviderHeaders)}
        />
        {showProviderHeaders ? (
          <HeaderFields rows={form.providerHeaders} onChange={field("providerHeaders")} />
        ) : null}
        <Button
          label={t("customModelDiscover")}
          variant="outline"
          icon="Search"
          busy={discovery.isPending}
          disabled={!connection.success || discovery.isPending || importList.isPending}
          onPress={() => {
            if (!connection.success) return;
            setRemoteFilter("");
            setRemoteLimit(DISCOVERY_PAGE_SIZE);
            setSelectedIds(new Set());
            importList.reset();
            discovery.mutate(connection.data);
          }}
        />
        {matchesConnection && discovery.error ? <ErrorBox error={discovery.error} /> : null}
        {remote ? (
          <Stack gap={8}>
            <Txt weight="600">
              {t("customModelDiscoveredCount", { count: remote.models.length })}
            </Txt>
            <Field
              placeholder={t("searchModels")}
              value={remoteFilter}
              onChangeText={(value) => {
                setRemoteFilter(value);
                setRemoteLimit(DISCOVERY_PAGE_SIZE);
              }}
            />
            {shownModels.map((model) => (
              <Row key={model.id} gap={8} justify="space-between" wrap>
                <Stack gap={2}>
                <SettingsSwitch
                  label={
                    model.name && model.name !== model.id ? `${model.name} · ${model.id}` : model.id
                  }
                  value={selectedIds.has(model.id)}
                  onValueChange={(checked) =>
                    setSelectedIds((current) => {
                      const next = new Set(current);
                      if (checked) next.add(model.id);
                      else next.delete(model.id);
                      return next;
                    })
                  }
                />
                {model.reasoning === true || model.imageInput === true ? (
                  <Txt size="xs" tone="muted">
                    {[model.reasoning === true ? t("customModelReasoning") : "", model.imageInput === true ? t("customModelImages") : ""].filter(Boolean).join(" · ")}
                  </Txt>
                ) : null}
                </Stack>
                <Button
                  label={t("use")}
                  small
                  variant="ghost"
                  onPress={() => useDiscoveredModel(model)}
                />
              </Row>
            ))}
            {remoteMatches.length === 0 ? <Txt tone="muted">{t("noModelsMatch")}</Txt> : null}
            {remoteMatches.length > remoteLimit ? (
              <Button
                label={t("customModelShowMore")}
                variant="outline"
                onPress={() => setRemoteLimit(remoteLimit + DISCOVERY_PAGE_SIZE)}
              />
            ) : null}
            <Row gap={8} wrap>
              <Button
                label={t("customModelSelectShown")}
                variant="outline"
                disabled={!remoteMatches.length}
                onPress={() => {
                  setSelectedIds(
                    (current) => new Set([...current, ...shownModels.map(({ id }) => id)]),
                  );
                }}
              />
              <Button
                label={t("customModelImportSelected", { count: selectedIds.size })}
                variant="primary"
                busy={importList.isPending}
                disabled={!canImport || selectedIds.size === 0}
                onPress={() => importDiscovered(true)}
              />
              <Button
                label={t("customModelImportAll")}
                variant="outline"
                disabled={!canImport}
                onPress={() => importDiscovered(false)}
              />
            </Row>
          </Stack>
        ) : null}
        {importList.error ? <ErrorBox error={importList.error} /> : null}
        {importList.data ? (
          <Txt>{t("customModelImported", { count: importList.data.added })}</Txt>
        ) : null}
        {importList.data?.refreshError ? <ErrorBox error={importList.data.refreshError} /> : null}
        <Field label={t("customModelId")} value={form.id} onChangeText={field("id")} />
        <Field label={t("customModelName")} value={form.name} onChangeText={field("name")} />
        <ModelCapabilityFields
          model={form}
          onChange={(change) => setForm((current) => ({ ...current, ...change }))}
        />
        <Button
          label={t("customModelAdvanced")}
          variant="outline"
          onPress={() => setAdvanced(!advanced)}
        />
        {advanced ? (
          <Stack gap={12}>
            <Field
              label={t("customModelUrlOverride")}
              value={form.modelBaseUrl}
              onChangeText={field("modelBaseUrl")}
            />
            <Chips
              label={t("customModelApiOverride")}
              value={form.modelApi}
              onChange={field("modelApi")}
              options={[
                { value: "", label: t("customModelInherit") },
                ...supportedApis.map((value) => ({ value, label: value })),
              ]}
            />
            <ModelTuningFields
              reasoning={form.reasoning}
              thinking={form.thinkingLevelMap}
              cost={form.cost}
              onThinkingChange={field("thinkingLevelMap")}
              onCostChange={field("cost")}
            />
            <Txt weight="600">{t("customModelHeaders")}</Txt>
            <HeaderFields rows={form.headers} onChange={field("headers")} />
          </Stack>
        ) : null}
        {add.error ? <ErrorBox error={add.error} /> : null}
        {add.data ? <Txt>{t("customModelSaved", { path: add.data.path })}</Txt> : null}
        {add.data?.refreshError ? <ErrorBox error={add.data.refreshError} /> : null}
        <Row justify="flex-end">
          <Button
            label={t("addCustomModel")}
            variant="primary"
            busy={add.isPending}
            disabled={!validated.success || add.isPending}
            onPress={() => {
              if (validated.success) add.mutate(validated.data);
            }}
          />
        </Row>
      </Card>
    </Stack>
  );
}
