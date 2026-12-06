import { useState } from "react";
import {
  configuredModelsRpc,
  customModelDetailsRpc,
  defaultToolsReadRpc,
  defaultToolsWriteRpc,
  manageCustomModelRpc,
  modelsRpc,
} from "../shared/contracts";
import { chatToolDefaultsRpc } from "../shared/chat-policy";
import { CustomModelEditor } from "./custom-model-editor";
import { usePiTranslation } from "./messages";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, ErrorBox, Field, Row, Spinner, Stack, Txt } from "./ui";

const PAGE_SIZE = 20;

export function ExistingModels() {
  const { t } = usePiTranslation();
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [customOnly, setCustomOnly] = useState(false);
  const [edit, setEdit] = useState<{
    provider: string;
    id: string;
    action: "edit" | "remove";
  } | null>(null);
  const catalog = useRpcQuery(modelsRpc, { scope: "chat", refresh: true }, { staleTime: 300_000 });
  const configured = useRpcQuery(configuredModelsRpc, {});
  const defaults = useRpcQuery(defaultToolsReadRpc, {});
  const manage = useRpcMutation(manageCustomModelRpc, {
    invalidates: [
      modelsRpc.name,
      configuredModelsRpc.name,
      customModelDetailsRpc.name,
      "pi.auth.check",
    ],
    onSuccess: () => setEdit(null),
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
  const current = defaults.data?.model;
  const updateDefault = (model: { provider: string; id: string } | null) => {
    if (defaults.data) saveDefault.mutate({ path: defaults.data.path, model });
  };
  const error =
    catalog.error ??
    catalog.data?.error ??
    configured.error ??
    defaults.error ??
    manage.error ??
    saveDefault.error;
  const refreshError = manage.data?.refreshError ?? saveDefault.data?.refreshError;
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
              setLimit(PAGE_SIZE);
            }}
          />
          <Button
            label={t("refresh")}
            small
            variant="outline"
            disabled={catalog.isFetching || configured.isFetching}
            onPress={() => {
              void catalog.refetch();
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
          setLimit(PAGE_SIZE);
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
      {!filtered.length && !catalog.isLoading && !configured.isLoading && !error ? (
        <Txt tone="muted">{t("noModelsMatch")}</Txt>
      ) : null}
      {filtered.slice(0, limit).map(({ provider, id, name, custom, available }) => {
        const active = current?.id === id && (!current.provider || current.provider === provider);
        const editing = edit?.id === id && edit.provider === provider ? edit : null;
        return (
          <Stack key={JSON.stringify([provider, id])} gap={8}>
            <Row gap={10} justify="space-between" wrap>
              <Stack gap={3}>
                <Row gap={8} wrap>
                  <Txt weight="600">{name}</Txt>
                  {custom ? <Badge label={t("existingModelsCustomBadge")} /> : null}
                  {active ? <Badge label={t("defaultModel")} /> : null}
                </Row>
                <Txt size="xs" tone="muted" mono>
                  {provider}/{id}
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
                  <>
                    <Button
                      label={t("edit")}
                      variant="outline"
                      small
                      disabled={manage.isPending}
                      onPress={() => setEdit({ provider, id, action: "edit" })}
                    />
                    <Button
                      label={t("delete")}
                      variant="outline"
                      small
                      disabled={manage.isPending}
                      onPress={() => setEdit({ provider, id, action: "remove" })}
                    />
                  </>
                ) : null}
              </Row>
            </Row>
            {editing?.action === "edit" ? (
              <CustomModelEditor
                provider={provider}
                id={id}
                pending={manage.isPending}
                onCancel={() => setEdit(null)}
                onSave={(changes) =>
                  manage.mutate({ provider, id, action: { type: "edit", changes } })
                }
              />
            ) : editing ? (
              <>
                <Txt>
                  {t(active ? "existingModelsRemoveDefault" : "existingModelsRemoveConfirm", {
                    model: `${provider}/${id}`,
                  })}
                </Txt>
                <Row gap={8} justify="flex-end" wrap>
                  <Button
                    label={t("cancel")}
                    variant="ghost"
                    disabled={manage.isPending}
                    onPress={() => setEdit(null)}
                  />
                  <Button
                    label={t("delete")}
                    variant="primary"
                    busy={manage.isPending}
                    disabled={manage.isPending}
                    onPress={() => manage.mutate({ provider, id, action: { type: "remove" } })}
                  />
                </Row>
              </>
            ) : null}
          </Stack>
        );
      })}
      {filtered.length > limit ? (
        <Button
          label={t("customModelShowMore")}
          variant="outline"
          onPress={() => setLimit(limit + PAGE_SIZE)}
        />
      ) : null}
    </Card>
  );
}
