import { openExternalUrl } from "@getpaseo/plugin/client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { providerLoginAnswerRpc, providerLoginCancelRpc, providerLoginListRpc, providerLoginStartRpc, providerLoginStatusRpc, type providerLoginOption } from "../shared/provider-login";
import { usePiTranslation } from "./messages";
import { poll, useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, CodeBlock, ErrorBox, Field, Notice, Row, Spinner, Stack, Txt, UiModal } from "./ui";

type Provider = z.infer<typeof providerLoginOption>;

export function ProviderLogins() {
  const { t } = usePiTranslation();
  const queries = useQueryClient();
  const providers = useRpcQuery(providerLoginListRpc, {});
  const [selected, setSelected] = useState<Provider>();
  const [search, setSearch] = useState("");
  if (providers.isPending) return <Spinner label={t("loading")} />;
  if (providers.error) return <ErrorBox error={providers.error} />;

  const query = search.trim().toLowerCase();
  const visible = providers.data.providers.filter((provider) =>
    `${provider.name} ${provider.id}`.toLowerCase().includes(query),
  );
  const refresh = () => {
    for (const name of [providerLoginListRpc.name, "pi.models", "pi.auth.check", "pi.overview", "pi.doctor"]) {
      void queries.invalidateQueries({ queryKey: [name] });
    }
  };
  return (
    <Stack gap={10}>
      <Row gap={8}>
        <Stack style={{ flex: 1 }}>
          <Field value={search} onChangeText={setSearch} placeholder={t("providerSearch")} />
        </Stack>
        <Button small variant="outline" icon="RefreshCw" label={t("refresh")} busy={providers.isFetching} onPress={refresh} />
      </Row>
      {visible.map((provider) => (
        <Card key={provider.id}>
          <Row gap={8} wrap>
            <Txt weight="600">{provider.name}</Txt>
            {provider.signedIn ? <Badge label={t("loggedIn")} tone="success" /> : null}
          </Row>
          <Txt size="sm" mono>{provider.id}</Txt>
          <Button small label={t("providerWebLogin")} icon="LogIn" onPress={() => setSelected(provider)} />
        </Card>
      ))}
      {!visible.length ? <Txt>{t("providerNoMatches")}</Txt> : null}
      {selected ? <WebLogin provider={selected} onClose={() => {
        setSelected(undefined);
        refresh();
      }} /> : null}
    </Stack>
  );
}

function WebLogin({ provider, onClose }: { provider: Provider; onClose(): void }) {
  const { t } = usePiTranslation();
  const queries = useQueryClient();
  const [value, setValue] = useState("");
  const start = useRpcMutation(providerLoginStartRpc, { toastErrors: false });
  const answer = useRpcMutation(providerLoginAnswerRpc, { toastErrors: false });
  const cancel = useRpcMutation(providerLoginCancelRpc);
  const id = start.data?.id;
  const status = useRpcQuery(providerLoginStatusRpc, { id: id ?? "" }, {
    enabled: Boolean(id),
    refetchInterval: (query) => poll(!query.state.data || query.state.data.state === "running"),
  });
  const login = status.data ?? start.data;
  const prompt = login?.prompt;
  const finished = login?.state === "done";
  useEffect(() => {
    if (!finished) return;
    for (const name of [providerLoginListRpc.name, "pi.models", "pi.auth.check", "pi.overview"]) {
      void queries.invalidateQueries({ queryKey: [name] });
    }
  }, [finished, queries]);

  const close = () => {
    if (start.isPending) return;
    if (id && login?.state === "running") cancel.mutate({ id });
    onClose();
  };
  const submit = (text: string) => {
    if (!id || !prompt || answer.isPending) return;
    answer.mutate({ id, prompt: prompt.id, value: text }, {
      onSuccess: (data) => {
        queries.setQueryData([providerLoginStatusRpc.name, { id }], data);
        setValue("");
        answer.reset();
      },
    });
  };
  const error = start.error ?? status.error ?? answer.error ?? login?.error;
  return (
    <UiModal title={provider.name} open onClose={close}>
      <Stack gap={12}>
        {!login || login.state === "failed" || login.state === "cancelled" ? (
          <Button label={t("providerWebLogin")} variant="primary" busy={start.isPending} onPress={() => {
            setValue("");
            answer.reset();
            start.mutate({ provider: provider.id });
          }} />
        ) : null}
        {error ? <ErrorBox error={error} /> : null}
        {login?.events.map((event) => (
          <Stack gap={6} key={event.type}>
            {event.type === "auth_url" || event.type === "device_code" ? (
              <>
                <Button label={t("openSignInPage")} icon="ExternalLink"
                  onPress={() => void openExternalUrl(event.type === "auth_url" ? event.url : event.verificationUri)} />
                {event.type === "device_code" ? <CodeBlock text={event.userCode} /> : event.instructions ? <Txt size="sm">{event.instructions}</Txt> : null}
              </>
            ) : <Txt size="sm">{event.message}</Txt>}
            {event.type === "info" ? event.links.map((link) => (
              <Button key={link.url} label={link.label ?? link.url} icon="ExternalLink" onPress={() => void openExternalUrl(link.url)} />
            )) : null}
          </Stack>
        ))}
        {prompt?.options.length ? (
          <Stack gap={6}>
            <Txt>{prompt.title}</Txt>
            {prompt.options.map((option) => <Button key={option} label={option} busy={answer.isPending} onPress={() => submit(option)} />)}
          </Stack>
        ) : prompt ? (
          <>
            <Field label={prompt.title || t("providerRedirectUrl")} placeholder={prompt.placeholder} value={value}
              onChangeText={setValue} secret={prompt.secret} onSubmit={() => submit(value)} />
            <Button label={t("providerContinue")} busy={answer.isPending} onPress={() => submit(value)} />
          </>
        ) : login?.state === "running" ? <Spinner label={t("providerWaiting")} /> : null}
        {finished ? <Notice tone="success">{t("providerLoginDone")}</Notice> : null}
      </Stack>
    </UiModal>
  );
}
