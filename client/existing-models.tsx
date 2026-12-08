import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  configuredModelsRpc,
  catalogModelDetailsRpc,
  editCatalogModelRpc,
  customModelDetailsRpc,
  defaultToolsReadRpc,
  defaultToolsWriteRpc,
  editCustomModelRpc,
  modelsRpc,
  removeModelProviderRpc,
  setModelProviderKeyRpc,
} from "../shared/contracts";
import { chatToolDefaultsRpc } from "../shared/chat-policy";
import { CatalogModelEditor } from "./catalog-model-editor";
import { CustomModelEditor } from "./custom-model-editor";
import { usePiTranslation } from "./messages";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, ErrorBox, Field, IconButton, Row, Spinner, Stack, Txt } from "./ui";

const PAGE_SIZE = 20;

export function ExistingModels() {
  const { t } = usePiTranslation();
  const queries = useQueryClient();
  const [filter, setFilter] = useState("");
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [customOnly, setCustomOnly] = useState(false);
  const [removeProvider, setRemoveProvider] = useState<string>();
  const [keyProvider, setKeyProvider] = useState<string>();
  const [apiKey, setApiKey] = useState("");
  const closeKeyEditor = () => {
    setKeyProvider(undefined);
    setApiKey("");
  };
  const [edit, setEdit] = useState<{ provider: string; id: string } | null>(null);
  const catalog = useRpcQuery(modelsRpc, {}, { staleTime: 300_000 });
  const refreshCatalog = useRpcMutation(modelsRpc, {
    onSuccess: (data) => queries.setQueryData([modelsRpc.name, {}], data),
  });
  const configured = useRpcQuery(configuredModelsRpc, {});
  const defaults = useRpcQuery(defaultToolsReadRpc, {});
  const saveModel = useRpcMutation(editCustomModelRpc, {
    invalidates: [
      modelsRpc.name,
      configuredModelsRpc.name,
      customModelDetailsRpc.name,
      "pi.auth.check",
    ],
    onSuccess: () => setEdit(null),
  });
  const saveCatalogModel = useRpcMutation(editCatalogModelRpc, {
    invalidates: [modelsRpc.name, catalogModelDetailsRpc.name],
    onSuccess: () => setEdit(null),
  });
  const saveKey = useRpcMutation(setModelProviderKeyRpc, {
    invalidates: [modelsRpc.name, configuredModelsRpc.name, "pi.auth.check"],
    toastErrors: false,
    onSuccess: closeKeyEditor,
  });
  const keyInput = setModelProviderKeyRpc.input.safeParse({ provider: keyProvider, apiKey });
  const remove = useRpcMutation(removeModelProviderRpc, {
    invalidates: [modelsRpc.name, configuredModelsRpc.name, customModelDetailsRpc.name, "pi.auth.check"],
    onSuccess: () => {
      setEdit(null);
      setRemoveProvider(undefined);
    },
  });
  const saveDefault = useRpcMutation(defaultToolsWriteRpc, {
    invalidates: [
      defaultToolsReadRpc.name,
      "pi.overview",
      "pi.settings.read",
      chatToolDefaultsRpc.name,
    ],
  });

  const models = new Map(
    (catalog.data?.models ?? []).map(({ provider, id }) => [
      JSON.stringify([provider, id]),
      { provider, id, name: id, custom: false, available: true },
    ]),
  );
  for (const model of configured.data?.models ?? []) {
    const key = JSON.stringify([model.provider, model.id]);
    models.set(key, { ...model, custom: true, available: models.has(key) });
  }
  const search = filter.trim().toLowerCase();
  const filtered = [...models.values()]
    .filter(
      ({ provider, name, id, custom }) =>
        (!customOnly || custom) && `${provider}/${id} ${name}`.toLowerCase().includes(search),
    )
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id));
  const groups = new Map<string, typeof filtered>();
  const connections = new Set(configured.data?.connections);
  const keyConnections = new Set(configured.data?.keyConnections);
  if (!customOnly) {
    for (const provider of connections) {
      if (provider.toLowerCase().includes(search)) groups.set(provider, []);
    }
  }
  for (const model of filtered) {
    const group = groups.get(model.provider);
    if (group) group.push(model);
    else groups.set(model.provider, [model]);
  }
  const current = defaults.data?.model;
  const updateDefault = (model: { provider: string; id: string } | null) => {
    if (defaults.data) saveDefault.mutate({ path: defaults.data.path, model });
  };
  const error =
    catalog.error ??
    refreshCatalog.error ??
    catalog.data?.error ??
    configured.error ??
    defaults.error ??
    saveModel.error ??
    saveCatalogModel.error ??
    remove.error ??
    saveDefault.error;
  const refreshError = remove.data?.refreshError ?? saveModel.data?.refreshError ?? saveCatalogModel.data?.refreshError ?? saveKey.data?.refreshError ?? saveDefault.data?.refreshError;
  return (
    <Card>
      <Row gap={8} justify="space-between" wrap>
        <Txt size="lg" weight="600">
          {t("existingModelsCount", { count: filtered.length })}
        </Txt>
        <Row gap={8} wrap>
          <Button
            label={t("existingModelsCustom")}
            small
            variant={customOnly ? "primary" : "outline"}
            onPress={() => {
              setCustomOnly(!customOnly);
              setLimits({});
            }}
          />
          <Button
            label={t("refresh")}
            small
            variant="outline"
            disabled={catalog.isFetching || refreshCatalog.isPending || configured.isFetching}
            onPress={() => {
              refreshCatalog.mutate({ refresh: true });
              void configured.refetch();
              void defaults.refetch();
            }}
          />
        </Row>
      </Row>
      <Field
        placeholder={t("searchModels")}
        value={filter}
        onChangeText={(value) => {
          setFilter(value);
          setLimits({});
        }}
      />
      {current ? (
        <Row gap={8} justify="space-between" wrap>
          <Txt>
            {t("defaultModel")} · {current.provider ? `${current.provider}/` : ""}
            {current.id}
          </Txt>
          <Button
            label={t("piChooseDefaultModelAutomatically")}
            small
            variant="outline"
            disabled={saveDefault.isPending}
            onPress={() => updateDefault(null)}
          />
        </Row>
      ) : null}
      {error ? <ErrorBox error={error} /> : null}
      {refreshError ? <ErrorBox error={refreshError} /> : null}
      {catalog.isLoading || configured.isLoading ? <Spinner /> : null}
      {!groups.size && !catalog.isLoading && !configured.isLoading && !error ? (
        <Txt tone="muted">{t("noModelsMatch")}</Txt>
      ) : null}
      {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([provider, group]) => {
        const limit = Object.hasOwn(limits, provider) ? limits[provider] : search ? PAGE_SIZE : 0;
        return (
          <Card key={provider}>
            <Row justify="space-between" gap={8} wrap>
              <Txt weight="600">{provider} · {group.length}</Txt>
              <Row gap={8} wrap>
                {group.length ? (
                  <IconButton
                    icon={limit ? "ChevronDown" : "ChevronRight"}
                    label={t(limit ? "existingModelsCollapse" : "existingModelsExpand")}
                    onPress={() => setLimits((previous) => ({ ...previous, [provider]: limit ? 0 : PAGE_SIZE }))}
                  />
                ) : null}
                {keyConnections.has(provider) && keyProvider !== provider ? (
                  <IconButton
                    icon="Pencil"
                    label={t("existingModelsEditProviderKey")}
                    disabled={saveKey.isPending || remove.isPending}
                    onPress={() => {
                      saveKey.reset();
                      setApiKey("");
                      setEdit(null);
                      setRemoveProvider(undefined);
                      setKeyProvider(provider);
                    }}
                  />
                ) : null}
                {connections.has(provider) ? (
                  <IconButton
                    icon="Trash2"
                    tone="danger"
                    label={t("existingModelsRemoveGroup")}
                    disabled={remove.isPending || saveModel.isPending || saveKey.isPending}
                    onPress={() => {
                      setEdit(null);
                      closeKeyEditor();
                      setRemoveProvider(provider);
                    }}
                  />
                ) : null}
              </Row>
            </Row>
            {keyProvider === provider ? (
              <Stack gap={8}>
                <Field
                  label={t("customModelNewKey")}
                  hint={t("customModelNewKeyHint", { provider })}
                  placeholder="$PROVIDER_API_KEY"
                  value={apiKey}
                  onChangeText={setApiKey}
                  secret
                />
                {saveKey.error ? <ErrorBox error={saveKey.error} /> : null}
                <Row gap={8} justify="flex-end" wrap>
                  <Button label={t("cancel")} variant="ghost" disabled={saveKey.isPending}
                    onPress={closeKeyEditor} />
                  <Button label={t("customModelSaveKey")} variant="primary" busy={saveKey.isPending}
                    disabled={!keyInput.success || saveKey.isPending}
                    onPress={() => {
                      if (keyInput.success) saveKey.mutate(keyInput.data);
                    }} />
                </Row>
              </Stack>
            ) : null}
            {saveKey.isSuccess && saveKey.variables?.provider === provider ? (
              <Txt>{t("customModelKeySaved")}</Txt>
            ) : null}
            {removeProvider === provider ? (
              <Stack gap={8}>
                <Txt>{t("existingModelsRemoveGroupConfirm", { provider })}</Txt>
                <Row gap={8} justify="flex-end" wrap>
                  <Button label={t("cancel")} variant="ghost" disabled={remove.isPending}
                    onPress={() => setRemoveProvider(undefined)} />
                  <Button label={t("existingModelsRemoveGroup")} variant="primary" busy={remove.isPending}
                    onPress={() => remove.mutate({ provider })} />
                </Row>
              </Stack>
            ) : null}
            {group.slice(0, limit).map(({ provider, id, name, custom, available }) => {
              const active = current?.id === id && (!current.provider || current.provider === provider);
              const editing = edit?.id === id && edit.provider === provider;
              return (
                <Stack key={JSON.stringify([provider, id])} gap={8}>
                  <Row gap={10} justify="space-between" wrap>
                    <Stack gap={3}>
                      <Row gap={8} wrap>
                        <Txt weight="600">{name}</Txt>
                        <Badge label={t(custom ? "existingModelsCustomBadge" : "existingModelsCatalogBadge")} />
                        {active ? <Badge label={t("defaultModel")} /> : null}
                      </Row>
                      <Txt size="xs" tone="muted" mono>
                        {id}
                      </Txt>
                    </Stack>
                    <Row gap={6} wrap>
                      {available && !active ? (
                        <Button
                          label={t("existingModelsMakeDefault")}
                          variant="outline"
                          small
                          disabled={!defaults.data || saveDefault.isPending}
                          onPress={() => updateDefault({ provider, id })}
                        />
                      ) : null}
                      <Button
                        label={t("edit")}
                        variant="outline"
                        small
                        disabled={saveModel.isPending || saveCatalogModel.isPending || remove.isPending || saveKey.isPending}
                        onPress={() => {
                          setRemoveProvider(undefined);
                          closeKeyEditor();
                          setEdit({ provider, id });
                        }}
                      />
                    </Row>
                  </Row>
                  {editing && custom ? (
                    <CustomModelEditor
                      provider={provider}
                      id={id}
                      pending={saveModel.isPending}
                      onCancel={() => setEdit(null)}
                      onSave={(changes) => saveModel.mutate({ provider, id, changes })}
                    />
                  ) : editing ? (
                    <CatalogModelEditor
                      provider={provider}
                      id={id}
                      pending={saveCatalogModel.isPending}
                      onCancel={() => setEdit(null)}
                      onSave={(changes) => saveCatalogModel.mutate({ provider, id, changes })}
                    />
                  ) : null}
                </Stack>
              );
            })}
            {limit > 0 && group.length > limit ? (
              <Button
                label={t("customModelShowMore")}
                variant="outline"
                onPress={() => setLimits((previous) => ({ ...previous, [provider]: limit + PAGE_SIZE }))}
              />
            ) : null}
          </Card>
        );
      })}
    </Card>
  );
}
