import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { useState } from "react";
import { catalogModelDetailsRpc, editCatalogModelRpc } from "../shared/contracts";
import { usePiTranslation } from "./messages";
import { ModelCapabilityFields } from "./model-fields";
import { useRpcQuery } from "./queries";
import { Button, ErrorBox, Row, Spinner, Stack } from "./ui";

type EditorProps = RpcInput<typeof catalogModelDetailsRpc> & {
  pending: boolean;
  onCancel: () => void;
  onSave: (changes: RpcInput<typeof editCatalogModelRpc>["changes"]) => void;
};

export function CatalogModelEditor({ provider, id, ...props }: EditorProps) {
  const details = useRpcQuery(catalogModelDetailsRpc, { provider, id }, { staleTime: 0 });
  if (details.isFetching) return <Spinner />;
  if (details.error) return <ErrorBox error={details.error} />;
  if (!details.data) return null;
  return <CatalogFields {...props} provider={provider} id={id} details={details.data} />;
}

function CatalogFields({
  provider, id, details, pending, onCancel, onSave,
}: EditorProps & { details: RpcOutput<typeof catalogModelDetailsRpc> }) {
  const { t } = usePiTranslation();
  const [draft, setDraft] = useState(() => ({
    contextWindow: String(details.contextWindow),
    maxTokens: String(details.maxTokens),
    reasoning: details.reasoning,
    imageInput: details.imageInput,
  }));
  const contextWindow = Number(draft.contextWindow);
  const maxTokens = Number(draft.maxTokens);
  const changes = {
    contextWindow: contextWindow === details.contextWindow ? undefined : contextWindow,
    maxTokens: maxTokens === details.maxTokens ? undefined : maxTokens,
    reasoning: draft.reasoning === details.reasoning ? undefined : draft.reasoning,
    imageInput: draft.imageInput === details.imageInput ? undefined : draft.imageInput,
  };
  const validated = editCatalogModelRpc.input.safeParse({ provider, id, changes });
  const outputTooLarge = (changes.contextWindow !== undefined || changes.maxTokens !== undefined) &&
    contextWindow > 0 && maxTokens > contextWindow;

  return (
    <Stack gap={10}>
      <ModelCapabilityFields
        model={draft}
        onChange={(change) => setDraft((current) => ({ ...current, ...change }))}
        outputTooLarge={outputTooLarge}
      />
      <Row gap={8} justify="flex-end" wrap>
        {details.overridden ? (
          <Button label={t("catalogModelReset")} variant="outline" disabled={pending}
            onPress={() => onSave(null)} />
        ) : null}
        <Button label={t("cancel")} variant="ghost" disabled={pending} onPress={onCancel} />
        <Button label={t("save")} variant="primary" busy={pending}
          disabled={pending || !validated.success || outputTooLarge ||
            Object.values(changes).every((value) => value === undefined)}
          onPress={() => {
            if (validated.success) onSave(validated.data.changes);
          }} />
      </Row>
    </Stack>
  );
}
