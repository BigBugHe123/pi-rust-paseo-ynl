import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  configuredModelsRpc,
  customModelDetailsRpc,
  defaultToolsReadRpc,
  defaultToolsWriteRpc,
  editCustomModelRpc,
  modelsRpc,
  removeModelProviderRpc,
} from "../shared/contracts";
import { chatToolDefaultsRpc } from "../shared/chat-policy";
import { CustomModelEditor } from "./custom-model-editor";
import { usePiTranslation } from "./messages";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, ErrorBox, Field, Row, Spinner, Stack, Txt } from "./ui";

const PAGE_SIZE = 20;

export function ExistingModels() {
  const { t } = usePiTranslation();
  const queries = useQueryClient();
  const [filter, setFilter] = useState("");
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [customOnly, setCustomOnly] = useState(false);
  const [removeProvider, setRemoveProvider] = useState<string>();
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
    remove.error ??
    saveDefault.error;
  const refreshError = remove.data?.refreshError ?? saveModel.data?.refreshError ?? saveDefault.data?.refreshError;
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
                  <Button
                    label={t(limit ? "existingModelsCollapse" : "existingModelsExpand")}
                    small
                    variant="outline"
                    onPress={() => setLimits((previous) => ({ ...previous, [provider]: limit ? 0 : PAGE_SIZE }))}
                  />
                ) : null}
                {connections.has(provider) ? (
                  <Button
                    label={t("existingModelsRemoveGroup")}
                    small
                    variant="outline"
                    disabled={remove.isPending || saveModel.isPending}
                    onPress={() => {
                      setEdit(null);
                      setRemoveProvider(provider);
                    }}
                  />
                ) : null}
              </Row>
            </Row>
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
                      {custom ? (
                        <Button
                          label={t("edit")}
                          variant="outline"
                          small
                          disabled={saveModel.isPending || remove.isPending}
                          onPress={() => {
                            setRemoveProvider(undefined);
                            setEdit({ provider, id });
                          }}
                        />
                      ) : null}
                    </Row>
                  </Row>
                  {editing ? (
                    <CustomModelEditor
                      provider={provider}
                      id={id}
                      pending={saveModel.isPending}
                      onCancel={() => setEdit(null)}
                      onSave={(changes) => saveModel.mutate({ provider, id, changes })}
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
