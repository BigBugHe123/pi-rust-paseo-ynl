import { useState, type ReactNode } from "react";
import type { RpcOutput } from "@getpaseo/plugin";
import { extensionConfigReadRpc, extensionConfigWriteRpc, type ScopeName } from "../shared/contracts";
import { subagentListRpc } from "../shared/subagents";
import { SubagentCreateForm } from "./subagent-create";
import { WorkspacePickerModal } from "./workspaces";
import { usePiTranslation } from "./messages";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, Chips, ErrorBox, Field, IconButton, Notice, Row, Section, Spinner, Stack, Switch, Txt } from "./ui";

const NAME = "subagents";
const BOOLEANS = { asyncByDefault: false, widget: true, advertise: true, messaging: true } as const;
const LIMITS = { maxParallel: 4, maxTasks: 8, maxRecentRuns: 20 } as const;
type Config = Record<string, unknown>;
type ConfigFile = RpcOutput<typeof extensionConfigReadRpc>["files"][number];

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function parseConfig(text: string): Config | null {
  const value = parseJson(text);
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Config) : null;
}

export function SubagentsManager({ cwd, configFiles }: { cwd: string; configFiles: (cwd: string) => ReactNode }) {
  const { t } = usePiTranslation();
  const [scope, setScope] = useState<ScopeName>(cwd ? "project" : "global");
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const project = selectedProject ?? cwd;
  const target = scope === "project" ? project : "";
  const ready = scope === "global" || !!target;
  const read = useRpcQuery(extensionConfigReadRpc, { name: NAME, cwd: target || undefined }, { staleTime: 10_000, enabled: ready });
  const global = parseConfig(read.data?.files.find((file) => file.scope === "global")?.text ?? "{}") ?? {};
  const file = ready ? read.data?.files.find((entry) => entry.scope === scope) : undefined;
  const config = file ? parseConfig(file.text) : null;
  return (
    <Stack gap={16}>
      <Stack gap={8}>
        <Chips label={t("subagentScope")} options={[{ value: "global", label: t("global") }, { value: "project", label: t("subagentProject") }]} value={scope} onChange={setScope} />
        {scope === "project" ? (
          <Stack gap={6}>
            <Row gap={8} wrap>
              {project ? <Txt size="sm" tone="muted" mono>{project}</Txt> : null}
              <Button small label={t("chooseAWorkspace")} icon="FolderOpen" onPress={() => setPicking(true)} />
            </Row>
            <Txt size="xs" tone="muted">{t("subagentWorkspaceHelp")}</Txt>
          </Stack>
        ) : null}
      </Stack>
      {ready ? (
        <>
          <SubagentCreateForm scope={scope} cwd={target} />
          <SubagentList cwd={target} />
        </>
      ) : null}
      <Section title={t("subagentsManager")} description={t("subagentsConfigHelp")}>
        {ready && read.isLoading ? <Spinner /> : null}
        {ready && read.error ? <ErrorBox error={read.error} /> : null}
        {file && config ? (
          <ConfigForm key={JSON.stringify([file.path, file.inheritedFrom, file.text])} cwd={target} file={file} initial={config} inherited={scope === "project" ? global : {}} />
        ) : file ? (
          <Notice tone="warning" title={file.path}>{t("subagentsInvalidConfig")}</Notice>
        ) : null}
      </Section>
      {ready ? configFiles(target) : null}
      <WorkspacePickerModal open={picking} value={project} title={t("chooseAWorkspace")} onChange={setSelectedProject} onClose={() => setPicking(false)} />
    </Stack>
  );
}

function SubagentList({ cwd }: { cwd: string }) {
  const { t } = usePiTranslation();
  const query = useRpcQuery(subagentListRpc, { cwd: cwd || undefined }, { staleTime: 10_000 });
  const sources = { builtin: t("builtIn"), global: t("global"), project: t("subagentProject") };
  return (
    <Section title={t("subagentDefinitions")} right={<IconButton icon="RefreshCw" label={t("refresh")} onPress={() => void query.refetch()} />}>
      {query.isLoading ? <Spinner /> : null}
      {query.error ? <ErrorBox error={query.error} /> : null}
      {query.data?.projectTrusted === false ? <Notice tone="warning">{t("subagentUntrustedProject")}</Notice> : null}
      {query.data ? (
        <Card>
          {query.data.agents.map((agent) => (
            <Stack key={agent.name} gap={3}>
              <Row wrap gap={6}>
                <Txt weight="600">{agent.name}</Txt>
                <Badge label={sources[agent.source]} />
              </Row>
              {agent.path ? <Txt size="xs" tone="muted" mono>{agent.path}</Txt> : null}
            </Stack>
          ))}
        </Card>
      ) : null}
    </Section>
  );
}

function ConfigForm({ cwd, file, initial, inherited }: { cwd: string; file: ConfigFile; initial: Config; inherited: Config }) {
  const { t } = usePiTranslation();
  const [draft, setDraft] = useState(initial);
  const write = useRpcMutation(extensionConfigWriteRpc, { invalidates: ["ext.config.read"], success: () => t("subagentsConfigSaved") });
  const set = (key: string, value: unknown) => {
    setDraft((current) => {
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  };
  const args = draft.extraArgs;
  const parsedArgs = typeof args === "string" ? parseJson(args) : args;
  const validArgs = args === undefined || (Array.isArray(parsedArgs) && parsedArgs.every((arg) => typeof arg === "string"));
  const validLimits = Object.keys(LIMITS).every((key) => {
    const value = draft[key];
    return value === undefined || (/^[0-9]+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) >= 1);
  });
  const changed = JSON.stringify(draft) !== JSON.stringify(initial);
  const save = () => {
    const config = { ...draft };
    for (const key of Object.keys(LIMITS)) {
      if (config[key] !== undefined) config[key] = Number(config[key]);
    }
    if (args !== undefined) config.extraArgs = parsedArgs;
    write.mutate({ name: NAME, scope: file.scope, cwd: cwd || undefined, text: JSON.stringify(config) });
  };
  return (
    <Card>
      <Stack gap={12}>
        <Stack gap={2}>
          <Txt weight="600">{file.scope === "global" ? t("global") : t("thisWorkspace")}</Txt>
          <Txt size="xs" tone="muted" mono>{file.path}</Txt>
          {file.inheritedFrom ? <Txt size="xs" tone="muted">{t("subagentsInheritedFile", { path: file.inheritedFrom })}</Txt> : null}
        </Stack>
        {Object.entries(BOOLEANS).map(([key, fallback]) => {
          const inheritedValue = inherited[key];
          const value = draft[key];
          const label = t(key as keyof typeof BOOLEANS);
          const effective = typeof value === "boolean" ? value : typeof inheritedValue === "boolean" ? inheritedValue : fallback;
          return (
            <Row key={key} justify="space-between" gap={8} wrap>
              <Txt>{label}</Txt>
              <Row gap={8}>
                <Button small variant="ghost" label={t("inherit")} disabled={value === undefined || write.isPending} onPress={() => set(key, undefined)} />
                <Switch label={label} value={effective} disabled={write.isPending} onChange={(next) => set(key, next)} />
              </Row>
            </Row>
          );
        })}
        {Object.entries(LIMITS).map(([key, fallback]) => {
          const value = inherited[key];
          const effective = typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? Math.max(1, value) : fallback;
          return <Field key={key} label={t(key as keyof typeof LIMITS)} placeholder={String(effective)} value={String(draft[key] ?? "")} onChangeText={(value) => set(key, value === "" ? undefined : value)} />;
        })}
        <Field label={t("subagentsPiBin")} placeholder={typeof inherited.piBin === "string" ? inherited.piBin : "pi"} value={typeof draft.piBin === "string" ? draft.piBin : ""} onChangeText={(value) => set("piBin", value || undefined)} mono />
        <Field
          label={t("subagentsExtraArgs")}
          hint={t("subagentsExtraArgsHelp")}
          placeholder={Array.isArray(inherited.extraArgs) ? JSON.stringify(inherited.extraArgs) : "[]"}
          value={typeof args === "string" ? args : args === undefined ? "" : JSON.stringify(args)}
          onChangeText={(value) => set("extraArgs", value.trim() ? value : undefined)}
          error={validArgs ? null : t("subagentsInvalidArgs")}
          mono
        />
        {!validLimits ? <Notice tone="warning">{t("subagentsInvalidLimits")}</Notice> : null}
        {write.error ? <ErrorBox error={write.error} /> : null}
        <Row justify="flex-end" gap={8}>
          <Button label={t("revert")} variant="ghost" disabled={!changed || write.isPending} onPress={() => setDraft(initial)} />
          <Button label={t("save")} variant="primary" disabled={!changed || !validLimits || !validArgs} busy={write.isPending} onPress={save} />
        </Row>
      </Stack>
    </Card>
  );
}
