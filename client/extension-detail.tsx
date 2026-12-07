// One extension: its switch, description, docs, commands you can run from Paseo, config files,
// and, for `deferred`, its rule manager.
import { usePiTranslation, type PiMessageKey } from "./messages";
import { openExternalUrl, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import {
  extensionCommandAnswerRpc,
  extensionCommandStartRpc,
  extensionCommandStopRpc,
  extensionCommandsRpc,
  extensionConfigReadRpc,
  extensionConfigWriteRpc,
  extensionDocsUrl,
  extensionsInfoRpc,
  overviewRpc,
  type CommandStep,
  type ExtensionCommand,
  type ExtensionInfo,
} from "../shared/contracts";
import { CommandDialogModal } from "./command-dialog";
import { DeferredManager } from "./deferred";
import { SubagentsManager } from "./subagents";
import type { ManagerTab } from "./host";

/** Extensions with a tab of their own. */
const MANAGED_BY_TAB: Record<string, { tab: ManagerTab; labelKey: PiMessageKey; icon: string; titleKey: PiMessageKey; bodyKey: PiMessageKey }> = {
  "claude-marketplace": {
    tab: "plugins",
    labelKey: "claudePlugins",
    icon: "Store",
    titleKey: "manageMarketplacesAndPlugins",
    bodyKey: "claudeTabHelp",
  },
  "subscription-router": {
    tab: "subscriptions",
    labelKey: "subscriptions",
    icon: "Gauge",
    titleKey: "manageAccountsAndPolicies",
    bodyKey: "subscriptionsTabHelp",
  },
  "context-include": {
    tab: "context",
    labelKey: "context",
    icon: "ScrollText",
    titleKey: "seeWhatItIncludes",
    bodyKey: "contextTabHelp",
  },
};
import { useRpcMutation, useRpcQuery } from "./queries";
import {
  Badge,
  Button,
  Card,
  CodeBlock,
  Empty,
  ErrorBox,
  Field,
  IconButton,
  Notice,
  Row,
  Section,
  Spinner,
  Stack,
  Switch,
  Txt,
  shortPath,
  tint,
  useUi,
} from "./ui";

export function ExtensionDetail({
  ext,
  cwd,
  busy,
  onToggle,
  onBack,
  onNavigate,
}: {
  ext: ExtensionInfo;
  cwd: string;
  busy: boolean;
  onToggle: () => void;
  onBack: () => void;
  onNavigate?: (tab: ManagerTab) => void;
}) {
  const { t } = usePiTranslation();
  const manager = MANAGED_BY_TAB[ext.name];
  const { theme, compact } = useUi();
  const marketplace = ext.source.startsWith("marketplace:") ? ext.source.slice("marketplace:".length) : null;
  const info = useRpcQuery(extensionsInfoRpc, { name: marketplace ?? ext.name }, { enabled: Boolean(marketplace), staleTime: 300_000 });
  const description = ext.description ?? info.data?.description;
  return (
    <Stack gap={24}>
      <Stack gap={12}>
        <Row gap={10} wrap>
          <IconButton icon="ArrowLeft" label={t("backToExtensions")} onPress={onBack} />
          <View style={{ width: 36, height: 36, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: tint(theme.colors.accent, 0.22) }}>
            <Icon name={ext.name === "deferred" ? "Layers" : ext.builtin ? "Box" : "Puzzle"} size={18} color={theme.colors.foreground} />
          </View>
          <Stack gap={0} style={{ flex: 1, minWidth: 160 }}>
            <Row gap={8} wrap>
              <Txt size="xl" weight="700">
                {ext.name}
              </Txt>
              {ext.builtin ? <Badge label={t("builtIn")} /> : null}
              {info.data?.fields.Installed ? <Badge label={info.data.fields.Installed} /> : null}
            </Row>
            <Txt size="xs" tone="muted" mono numberOfLines={1}>
              {ext.reference}
            </Txt>
          </Stack>
          <Row gap={10}>
            {marketplace ? <Button small variant="outline" icon="BookOpen" label={t("docs")} onPress={() => void openExternalUrl(extensionDocsUrl(marketplace))} /> : null}
            <Txt size="sm" tone="muted">
              {ext.enabled ? t("on") : t("off")}
            </Txt>
            <Switch value={ext.enabled} busy={busy} label={`${ext.enabled ? "Disable" : "Enable"} ${ext.name}`} onChange={onToggle} />
          </Row>
        </Row>
        {description ? (
          <Txt size="sm" tone="muted" style={{ maxWidth: compact ? undefined : 760 }}>
            {description}
          </Txt>
        ) : null}
        {!ext.enabled ? <Notice tone="muted">{t("thisExtensionIsOffSoPiDoes")}</Notice> : null}
      </Stack>
      {ext.name === "deferred" ? <DeferredManager cwd={cwd} /> : null}
      {ext.name === "subagents" ? <SubagentsManager cwd={cwd} configFiles={(directory) => <ConfigFiles name="subagents" cwd={directory} />} /> : null}
      {manager && onNavigate ? (
        <Notice tone="muted" title={t(manager.titleKey)} action={<Button small variant="primary" icon={manager.icon} label={t("openNamed", { name: t(manager.labelKey) })} onPress={() => onNavigate(manager.tab)} />}>
          {t(manager.bodyKey)}
        </Notice>
      ) : null}
      <Commands ext={ext} cwd={cwd} />
      {ext.name !== "subagents" ? <ConfigFiles name={marketplace ?? ext.name} cwd={cwd} /> : null}
    </Stack>
  );
}

function Commands({ ext, cwd }: { ext: ExtensionInfo; cwd: string }) {
  const { t } = usePiTranslation();
  const list = useRpcQuery(extensionCommandsRpc, { cwd: cwd || undefined }, { staleTime: 60_000, enabled: ext.enabled });
  const commands = (list.data?.commands ?? []).filter((command) => command.extension === ext.reference);
  const [open, setOpen] = useState<string | null>(null);
  if (!ext.enabled) return null;
  return (
    <Section
      title={t("commands")}
      description={t("runTheExtensionSSlashCommandsHere")}
      right={<IconButton icon="RefreshCw" label={t("refreshTheCommands")} onPress={() => void list.refetch()} />}
    >
      {list.isLoading ? <Spinner label={t("askingPiForItsCommands")} /> : null}
      {list.data?.error ? <ErrorBox error={list.data.error} /> : null}
      {list.data && commands.length === 0 && !list.data.error ? (
        <Card>
          <Empty icon="SquareSlash" title={t("noCommands")} body={t("thisExtensionAddsToolsOrBehaviorNot")} />
        </Card>
      ) : null}
      {commands.length ? (
        <Card padded={false} style={{ gap: 0 }}>
          {commands.map((command, index) => (
            <CommandRow key={command.name} command={command} cwd={cwd} first={index === 0} expanded={open === command.name} onToggle={() => setOpen(open === command.name ? null : command.name)} />
          ))}
        </Card>
      ) : null}
    </Section>
  );
}

function CommandRow({ command, cwd, first, expanded, onToggle }: { command: ExtensionCommand; cwd: string; first: boolean; expanded: boolean; onToggle: () => void }) {
  const { t } = usePiTranslation();
  const { theme } = useUi();
  const [args, setArgs] = useState("");
  const [ranArgs, setRanArgs] = useState("");
  const [step, setStep] = useState<CommandStep | null>(null);
  const start = useRpcMutation(extensionCommandStartRpc, { toastErrors: false, onSuccess: setStep });
  const answer = useRpcMutation(extensionCommandAnswerRpc, { toastErrors: false, onSuccess: setStep });
  const stop = useRpc(extensionCommandStopRpc);
  const waiting = step?.status === "waiting" && !answer.error ? step : null;
  const result = step?.status === "done" ? step.result : null;
  const output = step?.status === "waiting" ? step.output : (result?.output ?? []);
  const busy = start.isPending || answer.isPending || Boolean(waiting);
  // A command still waiting on a dialog when the screen closes is stopped, with its pi.
  const session = useRef<string | null>(null);
  session.current = waiting?.session ?? null;
  useEffect(
    () => () => {
      if (session.current) void stop({ session: session.current }).catch(() => {});
    },
    [],
  );
  const run = () => {
    if (busy) return;
    setStep(null);
    answer.reset();
    setRanArgs(args);
    start.mutate({ cwd: cwd || undefined, command: command.name, args });
  };
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderColor: theme.colors.border }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`/${command.name}`}
        onPress={onToggle}
        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, backgroundColor: hovered ? theme.colors.surface2 : "transparent" })}
      >
        <Txt size="sm" mono weight="600">
          {`/${command.name}`}
        </Txt>
        <Txt size="xs" tone="muted" numberOfLines={expanded ? undefined : 1} style={{ flex: 1 }}>
          {command.description}
        </Txt>
        <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={theme.colors.foregroundMuted} />
      </Pressable>
      {expanded ? (
        <Stack gap={10} style={{ paddingHorizontal: 12, paddingBottom: 12 }}>
          <Row gap={8} align="flex-start">
            <View style={{ flex: 1 }}>
              <Field value={args} onChangeText={setArgs} placeholder={t("arguments")} mono onSubmit={run} />
            </View>
            <Button label={t("run")} variant="primary" icon="Play" busy={busy} onPress={run} />
          </Row>
          {start.error ? <ErrorBox error={start.error} /> : null}
          {answer.error ? <ErrorBox error={answer.error} /> : null}
          {step ? (
            <Stack gap={8}>
              {output.map((notice, index) => (
                <Stack key={index} gap={4}>
                  {notice.level !== "info" ? <Badge label={notice.level} tone={notice.level === "error" ? "danger" : notice.level === "warning" ? "warning" : "muted"} /> : null}
                  <CodeBlock text={notice.text} maxHeight={360} />
                </Stack>
              ))}
              {result && !output.length ? (
                <Txt size="sm" tone="muted">
                  {`/${command.name} ran and printed nothing.`}
                </Txt>
              ) : null}
              {result?.agentInvoked ? <AgentTurn command={command.name} args={ranArgs} cwd={cwd} /> : null}
            </Stack>
          ) : null}
        </Stack>
      ) : null}
      <CommandDialogModal
        command={command.name}
        dialog={waiting?.dialog ?? null}
        busy={answer.isPending}
        onAnswer={(dialog, value) => waiting && answer.mutate({ session: waiting.session, dialog, answer: value })}
      />
    </View>
  );
}

/** The `pi/<provider>/<model>` that Paseo needs to create a pi agent on pi's default model. */
function piAgentProvider(defaults: { provider: string | null; model: string | null } | undefined): string | null {
  if (!defaults?.model) return null;
  if (defaults.provider) return `pi/${defaults.provider}/${defaults.model}`;
  return defaults.model.includes("/") ? `pi/${defaults.model}` : null;
}

/** The plugin stopped the agent turn the command started; a new pi agent can run the command instead. */
function AgentTurn({ command, args, cwd }: { command: string; args: string; cwd: string }) {
  const { t } = usePiTranslation();
  const paseo = usePaseo();
  const { navigation } = useUi();
  const overview = useRpcQuery(overviewRpc, { cwd: cwd || undefined }, { staleTime: 30_000 });
  const provider = piAgentProvider(overview.data?.defaults);
  const prompt = `/${command}${args.trim() ? ` ${args.trim()}` : ""}`;
  const create = useMutation({
    mutationFn: async () => (await paseo.agents.create({ cwd, config: { provider: provider! }, prompt })).id,
    onSuccess: (agentId) => navigation?.openAgent({ agentId }),
  });
  if (create.isSuccess && !navigation) {
    return <Notice tone="success" title={t("createdAPiAgent")}>{`It runs ${prompt} in ${shortPath(cwd)}. Open it from that workspace's agents in Paseo.`}</Notice>;
  }
  const blocker = !cwd
    ? "Choose a workspace at the top of the screen to run it in a new pi agent."
    : overview.data && !provider
      ? "Set pi's default model on the Overview tab to run it in a new pi agent."
      : null;
  return (
    <Stack gap={8}>
      <Notice
        tone="warning"
        title={t("theCommandStartedAnAgentTurn")}
        action={blocker ? undefined : <Button small variant="primary" icon="Bot" label={t("runInANewPiAgent")} busy={create.isPending} disabled={!provider} onPress={() => create.mutate()} />}
      >
        {`This temporary pi session has nobody to watch the turn, so it was stopped. ${blocker ?? `A new pi agent in ${shortPath(cwd)} runs ${prompt} as its first prompt.`}`}
      </Notice>
      {create.error ? <ErrorBox error={create.error} title={t("couldNotCreateTheAgent")} /> : null}
    </Stack>
  );
}

export function ConfigFiles({ name, cwd }: { name: string; cwd: string }) {
  const { t } = usePiTranslation();
  const read = useRpcQuery(extensionConfigReadRpc, { name, cwd: cwd || undefined }, { staleTime: 10_000 });
  const files = read.data?.files ?? [];
  return (
    <Section title={t("configFiles")} description={`ext/${name}.json in pi's agent directory, and in this workspace's .pi folder. Not every extension reads one; see its docs.`}>
      {read.isLoading ? <Spinner /> : null}
      {read.error ? <ErrorBox error={read.error} /> : null}
      {files.map((file) => (
        <ConfigFile key={file.path} name={name} cwd={cwd} file={file} />
      ))}
    </Section>
  );
}

function ConfigFile({ name, cwd, file }: { name: string; cwd: string; file: { scope: "global" | "project"; path: string; exists: boolean; text: string } }) {
  const { t } = usePiTranslation();
  const [open, setOpen] = useState(file.exists);
  const [text, setText] = useState(file.text);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setText(file.text), [file.text]);
  const write = useRpcMutation(extensionConfigWriteRpc, { invalidates: ["ext.config.read"], success: (result) => `Saved ${shortPath(result.path)}` });
  const validate = (value: string) => {
    try {
      const parsed = JSON.parse(value) as unknown;
      setError(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? null : "The config must be a JSON object.");
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <Card style={{ gap: 10 }}>
      <Row justify="space-between" gap={8}>
        <Stack gap={0} style={{ flex: 1 }}>
          <Row gap={6}>
            <Txt size="sm" weight="600">
              {file.scope === "global" ? t("global") : t("thisWorkspace")}
            </Txt>
            <Badge label={file.exists ? t("exists") : t("noFile")} tone={file.exists ? "success" : "muted"} />
          </Row>
          <Txt size="xs" tone="muted" mono numberOfLines={1}>
            {file.path}
          </Txt>
        </Stack>
        <Button small variant="outline" label={open ? t("close") : file.exists ? t("edit") : t("create")} onPress={() => setOpen(!open)} />
      </Row>
      {open ? (
        <Stack gap={8}>
          <Field
            value={text}
            onChangeText={(value) => {
              setText(value);
              validate(value);
            }}
            multiline
            mono
            minHeight={160}
            error={error}
          />
          {write.error ? <ErrorBox error={write.error} /> : null}
          <Row justify="flex-end">
            <Button label={t("revert")} variant="ghost" disabled={text === file.text} onPress={() => setText(file.text)} />
            <Button label={t("save")} variant="primary" disabled={Boolean(error) || (file.exists && text === file.text)} busy={write.isPending} onPress={() => write.mutate({ name, scope: file.scope, cwd: cwd || undefined, text })} />
          </Row>
        </Stack>
      ) : null}
    </Card>
  );
}
