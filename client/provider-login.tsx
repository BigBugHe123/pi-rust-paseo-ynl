import { openExternalUrl } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { providerLoginAnswerRpc, providerLoginCancelRpc, providerLoginListRpc, providerLoginStartRpc, providerLoginStatusRpc, providerLogoutRpc, type providerLoginOption } from "../shared/provider-login";
import { usePiTranslation } from "./messages";
import { poll, useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, ErrorBox, Field, Notice, Row, Spinner, Stack, Txt, UiModal, errorMessage } from "./ui";

type Provider = z.infer<typeof providerLoginOption>;
const loginQueries = [providerLoginListRpc.name, "pi.models", "pi.auth.check", "pi.overview", "pi.doctor", "pi.usage"];

export function ProviderLogins() {
  const { t } = usePiTranslation();
  const queries = useQueryClient();
  const providers = useRpcQuery(providerLoginListRpc, {});
  const [selected, setSelected] = useState<Provider>();
  const [search, setSearch] = useState("");
  const [signingOut, setSigningOut] = useState<string>();
  const logout = useRpcMutation(providerLogoutRpc, {
    invalidates: loginQueries,
    onSuccess: () => setSigningOut(undefined),
  });
  if (providers.isPending) return <Spinner label={t("loading")} />;
  if (providers.error) return <ErrorBox error={providers.error} />;

  const query = search.trim().toLowerCase();
  const visible = providers.data.providers.filter((provider) =>
    `${provider.name} ${provider.id}`.toLowerCase().includes(query),
  );
  const refresh = () => {
    for (const name of loginQueries) {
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
          {provider.signedIn ? (
            signingOut !== provider.id ? (
              <Button small variant="outline" label={t("signOut")} icon="LogOut"
                disabled={logout.isPending} onPress={() => {
                  logout.reset();
                  setSigningOut(provider.id);
                }} />
            ) : null
          ) : (
            <Button small label={t("providerWebLogin")} icon="LogIn"
              disabled={logout.isPending} onPress={() => setSelected(provider)} />
          )}
          {signingOut === provider.id ? (
            <Stack gap={8}>
              <Txt>{t("providerSignOutConfirm", { provider: provider.name })}</Txt>
              {logout.variables?.provider === provider.id && logout.error ? <ErrorBox error={logout.error} /> : null}
              <Row gap={8} wrap>
                <Button small variant="ghost" label={t("cancel")} disabled={logout.isPending}
                  onPress={() => setSigningOut(undefined)} />
                <Button small variant="primary" label={t("signOut")} busy={logout.isPending}
                  disabled={!provider.signedIn || logout.isPending}
                  onPress={() => logout.mutate({ provider: provider.id })} />
              </Row>
            </Stack>
          ) : null}
        </Card>
      ))}
      {logout.data?.refreshError ? <ErrorBox error={logout.data.refreshError} /> : null}
      {!visible.length ? <Txt>{t("providerNoMatches")}</Txt> : null}
      {selected ? <WebLogin provider={selected} onClose={() => setSelected(undefined)} /> : null}
    </Stack>
  );
}

function WebLogin({ provider, onClose }: { provider: Provider; onClose(): void }) {
  const { t } = usePiTranslation();
  const queries = useQueryClient();
  const toast = useToast();
  const [value, setValue] = useState("");
  const [showFallback, setShowFallback] = useState(false);
  const start = useRpcMutation(providerLoginStartRpc, { toastErrors: false });
  const answer = useRpcMutation(providerLoginAnswerRpc, { toastErrors: false });
  const cancel = useRpcMutation(providerLoginCancelRpc);
  const { mutate: startLogin } = start;
  const { reset: resetAnswer } = answer;
  const begin = useCallback(() => {
    setValue("");
    setShowFallback(false);
    resetAnswer();
    startLogin({ provider: provider.id });
  }, [provider.id, resetAnswer, startLogin]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    begin();
  }, [begin]);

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
    for (const name of loginQueries) {
      void queries.invalidateQueries({ queryKey: [name] });
    }
  }, [finished, queries]);

  const close = () => {
    if (start.isPending) return;
    if (id && login?.state === "running") cancel.mutate({ id });
    onClose();
  };
  const submit = (text: string) => {
    if (!id || !prompt || answer.isPending || !text.trim()) return;
    answer.mutate({ id, prompt: prompt.id, value: text }, {
      onSuccess: (data) => {
        queries.setQueryData([providerLoginStatusRpc.name, { id }], data);
        if (!data.prompt?.error) setValue("");
        answer.reset();
      },
    });
  };
  const openPage = (url: string) => {
    void openExternalUrl(url).catch((error: unknown) => toast.error(errorMessage(error)));
  };
  const error = finished ? null : start.error ?? status.error ?? login?.error ?? answer.error;
  const canRetry = Boolean(start.error) || login?.state === "failed" || login?.state === "cancelled";
  return (
    <UiModal title={provider.name} open onClose={close} scrollable>
      <Stack gap={12}>
        {error ? <ErrorBox error={error} /> : null}
        {!login && !error ? <Spinner label={t("startingTheSignIn")} /> : null}
        {login?.events.map((event) => (
          <Stack gap={6} key={event.type}>
            {event.type === "auth_url" || event.type === "device_code" ? (
              <>
                {event.type === "auth_url" ? (
                  <Button label={t("openSignInPage")} variant="primary" icon="ExternalLink" onPress={() => openPage(event.url)} />
                ) : null}
                {event.type === "device_code" ? (
                  <Row gap={8} justify="space-between" wrap>
                    <Txt mono weight="600">{event.userCode}</Txt>
                    <Button small label={t("copyProviderLoginCodeAndOpen")} icon="ExternalLink" variant="primary" onPress={() => {
                      void copyText(event.userCode).then(
                        () => toast.show(t("providerLoginCodeCopied"), { variant: "success" }),
                        (error: unknown) => toast.error(errorMessage(error)),
                      );
                      openPage(event.verificationUri);
                    }} />
                  </Row>
                ) : event.instructions ? <Txt size="sm">{event.instructions}</Txt> : null}
              </>
            ) : <Txt size="sm">{event.message}</Txt>}
            {event.type === "info" ? event.links.map((link) => (
              <Button key={link.url} label={link.label ?? link.url} icon="ExternalLink" onPress={() => openPage(link.url)} />
            )) : null}
          </Stack>
        ))}
        {prompt?.fallback && !showFallback ? (
          <>
            <Spinner label={t("providerWaiting")} />
            <Button small label={t("providerManualRedirect")} variant="outline" onPress={() => setShowFallback(true)} />
          </>
        ) : prompt?.options.length ? (
          <Stack gap={6}>
            <Txt>{prompt.title}</Txt>
            {prompt.error ? <ErrorBox error={prompt.error} /> : null}
            {prompt.options.map((option) => <Button key={option} label={option} busy={answer.isPending} onPress={() => submit(option)} />)}
          </Stack>
        ) : prompt ? (
          <>
            <Field label={prompt.fallback ? t("providerRedirectUrl") : prompt.title} placeholder={prompt.placeholder} value={value}
              onChangeText={setValue} secret={prompt.secret} error={prompt.error} onSubmit={() => submit(value)} />
            <Button label={t("providerContinue")} disabled={!value.trim()} busy={answer.isPending} onPress={() => submit(value)} />
          </>
        ) : login?.state === "running" ? <Spinner label={t("providerWaiting")} /> : null}
        {finished ? <Notice tone="success">{t("providerLoginDone")}</Notice> : null}
        <Row justify="flex-end" gap={8} wrap>
          {canRetry ? <Button label={t("tryAgain")} variant="outline" onPress={begin} /> : null}
          <Button label={t(finished || canRetry ? "close" : "cancel")} variant={finished ? "primary" : "ghost"}
            disabled={start.isPending} onPress={close} />
        </Row>
      </Stack>
    </UiModal>
  );
}
