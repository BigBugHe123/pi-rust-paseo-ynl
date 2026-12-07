import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { useState } from "react";
import {
  customModelDetailsRpc,
  discoverConfiguredModelRpc,
  editCustomModelRpc,
  CUSTOM_MODEL_DEFAULT_CONTEXT,
  CUSTOM_MODEL_DEFAULT_MAX_TOKENS,
  setModelProviderKeyRpc,
  modelsRpc,
} from "../shared/contracts";
import { providerLoginListRpc } from "../shared/provider-login";
import { THINKING_LEVELS } from "../shared/workflow";
import { usePiTranslation } from "./messages";
import { enteredHeaders, HeaderFields } from "./model-headers";
import {
  ModelCapabilityFields,
  ModelTuningFields,
  modelCost,
  modelThinkingDraft,
  modelThinkingMap,
  type ModelCostDraft,
} from "./model-fields";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Button, Chips, ErrorBox, Field, Row, Spinner, Stack, Txt } from "./ui";

type ModelDetails = RpcOutput<typeof customModelDetailsRpc>;
type Changes = RpcInput<typeof editCustomModelRpc>["changes"];

export function CustomModelEditor({
  provider,
  id,
  ...props
}: {
  provider: string;
  id: string;
  pending: boolean;
  onCancel: () => void;
  onSave: (changes: Changes) => void;
}) {
  const details = useRpcQuery(customModelDetailsRpc, { provider, id }, { staleTime: 0 });
  if (details.isFetching && !details.data) return <Spinner />;
  if (details.error) return <ErrorBox error={details.error} />;
  if (!details.data) return null;
  return <ModelFields {...props} provider={provider} id={id} details={details.data} />;
}

function ModelFields({
  provider,
  id,
  details,
  pending,
  onCancel,
  onSave,
}: {
  provider: string;
  id: string;
  details: ModelDetails;
  pending: boolean;
  onCancel: () => void;
  onSave: (changes: Changes) => void;
}) {
  const { t } = usePiTranslation();
  const [initial] = useState(() => ({
    name: details.name || id,
    api: details.api ?? "",
    baseUrl: details.baseUrl ?? "",
    contextWindow: String(details.contextWindow ?? ""),
    maxTokens: String(details.maxTokens ?? ""),
    reasoning: details.reasoning ?? false,
    imageInput: details.imageInput ?? false,
    cost: Object.fromEntries(
      Object.entries(details.cost ?? {}).map(([key, value]) => [key, String(value)]),
    ) as ModelCostDraft,
    thinking: modelThinkingDraft(details.thinkingLevelMap),
  }));
  const [draft, setDraft] = useState(initial);
  const [headers, setHeaders] = useState<NonNullable<Changes["headers"]>>([]);
  const [apiKey, setApiKey] = useState("");
  const saveKey = useRpcMutation(setModelProviderKeyRpc, {
    invalidates: [modelsRpc.name, "pi.auth.check"],
    onSuccess: () => setApiKey(""),
  });
  const discovery = useRpcMutation(discoverConfiguredModelRpc, {
    toastErrors: false,
    onSuccess: (model) => setDraft((current) => ({
      ...current,
      reasoning: model.reasoning ?? current.reasoning,
      imageInput: model.imageInput ?? current.imageInput,
      thinking: model.thinkingLevelMap ? modelThinkingDraft(model.thinkingLevelMap) : current.thinking,
    })),
  });
  const keyInput = setModelProviderKeyRpc.input.safeParse({ provider, apiKey });
  const field =
    <K extends keyof typeof draft>(key: K) =>
    (value: (typeof draft)[K]) => {
      setDraft((current) => ({ ...current, [key]: value }));
    };
  const changes: Changes = {};
  if (draft.name.trim() !== initial.name) changes.name = draft.name.trim();
  if (draft.api !== initial.api) changes.api = draft.api || null;
  if (draft.baseUrl.trim() !== initial.baseUrl) changes.baseUrl = draft.baseUrl.trim() || null;
  if (draft.contextWindow !== initial.contextWindow)
    changes.contextWindow = draft.contextWindow.trim() ? Number(draft.contextWindow) : null;
  if (draft.maxTokens !== initial.maxTokens)
    changes.maxTokens = draft.maxTokens.trim() ? Number(draft.maxTokens) : null;
  if (draft.reasoning !== initial.reasoning) changes.reasoning = draft.reasoning;
  if (draft.imageInput !== initial.imageInput) changes.imageInput = draft.imageInput;
  const cost = modelCost(draft.cost, initial.cost);
  if (cost) changes.cost = cost;
  if (
    THINKING_LEVELS.some(
      (level) => (draft.thinking[level] ?? "") !== (initial.thinking[level] ?? ""),
    )
  ) {
    changes.thinkingLevelMap = modelThinkingMap(draft.thinking);
  }
  const updates = enteredHeaders(headers);
  if (updates.length) changes.headers = updates;
  const validated = editCustomModelRpc.input.safeParse({ provider, id, changes });
  const context = Number(draft.contextWindow || CUSTOM_MODEL_DEFAULT_CONTEXT);
  const output = Number(draft.maxTokens || CUSTOM_MODEL_DEFAULT_MAX_TOKENS);
  const outputTooLarge =
    (changes.contextWindow !== undefined || changes.maxTokens !== undefined) &&
    context > 0 &&
    output > context;
  const catalog = useRpcQuery(providerLoginListRpc, {}, { staleTime: 60_000 });
  const apis = [...new Set([...(catalog.data?.customModelApis ?? []), initial.api].filter(Boolean))];
  const inheritApi = details.inheritedApi
    ? [{ value: "", label: t("customModelInheritedApi", { api: details.inheritedApi }) }]
    : initial.api
      ? []
      : [{ value: "", label: t("customModelInherit") }];
  const missingBaseUrl = Boolean(
    initial.baseUrl && !details.inheritedBaseUrl && !draft.baseUrl.trim(),
  );

  return (
    <Stack gap={10}>
      <Field label={t("customModelName")} value={draft.name} onChangeText={field("name")} />
      <Field
        label={t("customModelUrlOverride")}
        hint={details.inheritedBaseUrl ? t("customModelClearUrl") : undefined}
        value={draft.baseUrl}
        onChangeText={field("baseUrl")}
        placeholder={details.inheritedBaseUrl}
      />
      <Chips
        label={t("customModelApiOverride")}
        value={draft.api}
        onChange={field("api")}
        options={[...inheritApi, ...apis.map((value) => ({ value, label: value }))]}
      />
      <Field
        label={t("customModelNewKey")}
        hint={t("customModelNewKeyHint", { provider })}
        placeholder="$PROVIDER_API_KEY"
        value={apiKey}
        onChangeText={(value) => {
          setApiKey(value);
          if (saveKey.isSuccess || saveKey.isError) saveKey.reset();
        }}
        secret
      />
      {saveKey.error ? <ErrorBox error={saveKey.error} /> : null}
      {saveKey.data ? <Txt>{t("customModelKeySaved")}</Txt> : null}
      {saveKey.data?.refreshError ? <ErrorBox error={saveKey.data.refreshError} /> : null}
      <Row justify="flex-end">
        <Button
          label={t("customModelSaveKey")}
          variant="outline"
          busy={saveKey.isPending}
          disabled={pending || saveKey.isPending || !keyInput.success}
          onPress={() => {
            if (keyInput.success) saveKey.mutate(keyInput.data);
          }}
        />
      </Row>
      <Button label={t("refreshModelCapabilities")} variant="outline" busy={discovery.isPending}
        onPress={() => discovery.mutate({ provider, id })} />
      {discovery.error ? <ErrorBox error={discovery.error} /> : null}
      {discovery.data && discovery.data.reasoning === undefined && discovery.data.imageInput === undefined ? (
        <Txt tone="muted">{t("modelCapabilitiesUnreported")}</Txt>
      ) : null}
      <ModelCapabilityFields
        model={draft}
        onChange={(change) => setDraft((current) => ({ ...current, ...change }))}
        outputTooLarge={outputTooLarge}
      />
      <ModelTuningFields
        reasoning={draft.reasoning}
        thinking={draft.thinking}
        cost={draft.cost}
        onThinkingChange={field("thinking")}
        onCostChange={field("cost")}
      />
      <Txt weight="600">{t("customModelHeaders")}</Txt>
      <Txt tone="muted">{t("customModelEditHeadersHint")}</Txt>
      <HeaderFields rows={headers} onChange={setHeaders} />
      <Row gap={8} justify="flex-end" wrap>
        <Button
          label={t("cancel")}
          variant="ghost"
          disabled={pending || saveKey.isPending}
          onPress={onCancel}
        />
        <Button
          label={t("save")}
          variant="primary"
          busy={pending}
          disabled={
            pending ||
            saveKey.isPending ||
            !Object.keys(changes).length ||
            !validated.success ||
            outputTooLarge ||
            missingBaseUrl
          }
          onPress={() => {
            if (validated.success) onSave(validated.data.changes);
          }}
        />
      </Row>
    </Stack>
  );
}
