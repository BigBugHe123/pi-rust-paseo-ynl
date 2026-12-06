// The Context tab: what pi puts in every session's system prompt. SYSTEM.md and APPEND_SYSTEM.md,
// globally and per workspace; the context files (AGENTS.md, CLAUDE.md) pi loads for the workspace;
// and the `@path` includes of the context-include extension.
import { usePiTranslation } from "./messages";
import { Icon } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { contextRpc, type ContextFile, type ResourceFile } from "../shared/resources";
import { ConfigFiles } from "./extension-detail";
import { FileCard } from "./files";
import { ExtensionGate } from "./gate";
import { useRpcQuery } from "./queries";
import { Badge, ErrorBox, Notice, Row, Section, Spinner, Stack, Txt, shortPath, useUi } from "./ui";
import { WorkspaceNotices } from "./workspaces";

const SYSTEM_TEMPLATE = "You are a coding assistant working in this repository.\n\n";
const APPEND_TEMPLATE = "## House rules\n\n- \n";
const CONTEXT_TEMPLATE = "# Instructions\n\n";

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

export function ContextTab({ cwd }: { cwd: string }) {
  const { t } = usePiTranslation();
  const data = useRpcQuery(contextRpc, { cwd: cwd || undefined }, { staleTime: 10_000 });
  const value = data.data;
  return (
    <Stack gap={24}>
      {cwd ? <WorkspaceNotices cwd={cwd} what="the workspace's SYSTEM.md and APPEND_SYSTEM.md" /> : null}
      {data.error ? <ErrorBox error={data.error} /> : null}
      {data.isLoading ? <Spinner label={t("readingPiSPromptFiles")} /> : null}
      {value ? (
        <>
          <Section
            title={t("systemPrompt")}
            description={t("systemMdReplacesPiSBuiltIn")}
          >
            <Row gap={8} wrap>
              <Txt size="sm" tone="muted">
                {t("inUse")}</Txt>
              <Badge
                icon="FileText"
                tone={value.system.active === "default" ? "muted" : "accent"}
                label={value.system.active === "default" ? t("piSBuiltInPrompt") : value.system.active === "project" ? t("workspaceSystemMd") : t("globalSystemMd")}
              />
              <Txt size="sm" tone="muted">
                +
              </Txt>
              <Badge icon="ListPlus" tone={value.append.active === "none" ? "muted" : "accent"} label={value.append.active === "none" ? t("noAddendum") : value.append.active === "project" ? t("workspaceAppendSystemMd") : t("globalAppendSystemMd")} />
            </Row>
            <PromptPair
              cwd={cwd}
              name="SYSTEM.md"
              global={value.system.global}
              project={value.system.project}
              active={value.system.active}
              template={SYSTEM_TEMPLATE}
              note={t("replacesPiSBuiltInPromptWithout")}
            />
            <PromptPair cwd={cwd} name="APPEND_SYSTEM.md" global={value.append.global} project={value.append.project} active={value.append.active} template={APPEND_TEMPLATE} />
          </Section>
          <Section
            title={t("contextFiles")}
            description={t("piAddsTheseToEverySessionHere")}
          >
            {value.contextFiles.length === 0 ? (
              <Txt size="sm" tone="muted">
                {t("noContextFilesHere")}</Txt>
            ) : null}
            {value.contextFiles.map((file, index) => (
              <ContextFileCard key={file.path} file={file} index={index} cwd={cwd} />
            ))}
            {value.missing.map((file) => (
              <FileCard
                key={file.path}
                cwd={cwd}
                file={file}
                title={file.origin === "agent" ? t("globalAgentsMd") : t("thisWorkspaceSAgentsMd")}
                description={file.origin === "agent" ? t("everyPiSessionReadsItInEvery") : t("sessionsInThisWorkspaceAndBelowRead")}
                template={CONTEXT_TEMPLATE}
                createLabel={t("create")}
              />
            ))}
          </Section>
          <Section title={t("includes")} description={t("withTheContextIncludeExtensionOnA")}>
            <ExtensionGate name="context-include">{t("contextFilesKeepTheirPathLinesAs")}</ExtensionGate>
            <ConfigFiles name="context-include" cwd={cwd} />
          </Section>
        </>
      ) : null}
    </Stack>
  );
}

function PromptPair({
  cwd,
  name,
  global,
  project,
  active,
  template,
  note,
}: {
  cwd: string;
  name: string;
  global: ResourceFile;
  project: ResourceFile | null;
  active: string;
  template: string;
  note?: string;
}) {
  const { t } = usePiTranslation();
  const inUse = <Badge label={t("inUse2")} tone="success" icon="Check" />;
  const shadowed = <Badge label={t("overridden")} tone="warning" />;
  return (
    <Stack gap={10}>
      <FileCard
        cwd={cwd}
        file={global}
        title={t("globalNamed", { name })}
        description={global.exists ? undefined : note}
        template={template}
        badges={global.exists ? (active === "global" ? inUse : active === "project" ? shadowed : null) : null}
      />
      {project ? (
        <FileCard
          cwd={cwd}
          file={project}
          title={t("workspaceNamed", { name })}
          description={project.exists ? undefined : `In ${shortPath(project.path.replace(/\/[^/]+$/, ""))}. Wins over the global file in this workspace.`}
          template={template}
          badges={project.exists && active === "project" ? inUse : null}
        />
      ) : null}
    </Stack>
  );
}

function ContextFileCard({ file, index, cwd }: { file: ContextFile; index: number; cwd: string }) {
  const { t } = usePiTranslation();
  const { theme } = useUi();
  const label = file.origin === "agent" ? t("piAgentDirectory") : file.origin === "workspace" ? t("thisWorkspace") : shortPath(file.path.replace(/\/[^/]+$/, "") || "/");
  return (
    <FileCard
      cwd={cwd}
      file={file}
      title={`${index + 1}. ${label}`}
      badges={
        <>
          <Badge label={file.path.split("/").pop() ?? ""} />
          <Badge label={kb(file.bytes)} />
        </>
      }
    >
      {file.includes.length ? (
        <Stack gap={4}>
          {file.includes.map((include) => (
            <Row key={`${include.line}:${include.ref}`} gap={8}>
              <Icon name={include.exists ? "CornerDownRight" : "CircleAlert"} size={13} color={include.exists ? theme.colors.foregroundMuted : theme.colors.statusWarning} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt size="xs" mono numberOfLines={1} tone={include.exists ? "muted" : "warning"}>
                  {`@${include.ref}${include.exists ? "" : " (missing)"}`}
                </Txt>
              </View>
              <Txt size="xs" tone="muted">{t("lineNumber", { number: include.line })}</Txt>
            </Row>
          ))}
        </Stack>
      ) : null}
      {file.origin === "parent" ? <Notice tone="muted">{t("thisFileIsAboveTheWorkspaceSo")}</Notice> : null}
    </FileCard>
  );
}
