import { useState } from "react";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, View } from "react-native";
import { PI_BASIC_TOOL_NAMES, type ScopeName } from "../shared/contracts";
import { SUBAGENT_EXPOSURES, SUBAGENT_PROMPT_MODES, SUBAGENT_THINKING, subagentCreateRpc, subagentDefinition, subagentListRpc } from "../shared/subagents";
import { usePiTranslation } from "./messages";
import { useRpcMutation } from "./queries";
import { Button, Card, Chips, ErrorBox, Field, Notice, Row, Section, Stack, Txt, useUi } from "./ui";

const INITIAL = {
  name: "",
  description: "",
  model: "",
  thinking: "inherit" as (typeof SUBAGENT_THINKING)[number],
  toolMode: "all" as "all" | "selected" | "none",
  tools: [] as string[],
  disallowedTools: [] as string[],
  maxTurns: "",
  systemPromptMode: "append" as (typeof SUBAGENT_PROMPT_MODES)[number],
  exposure: "inherit" as (typeof SUBAGENT_EXPOSURES)[number],
  prompt: "",
};

const KNOWN_TOOLS = [...PI_BASIC_TOOL_NAMES, "agent_message"];

function ToolChecklist({ label, value, onChange }: { label: string; value: string[]; onChange: (next: string[]) => void }) {
  const { t } = usePiTranslation();
  const { theme } = useUi();
  const [filter, setFilter] = useState("");
  const name = filter.trim();
  const options = [...new Set([...KNOWN_TOOLS, ...value])];
  const visible = options.filter((tool) => value.includes(tool) || tool.toLowerCase().includes(name.toLowerCase()));
  const canAdd = /^[^,\s]+$/.test(name) && !options.includes(name) && name !== "*" && name !== "all" && name !== "subagent";
  const add = () => {
    if (!canAdd) return;
    onChange([...value, name]);
    setFilter("");
  };
  return (
    <Stack gap={8}>
      <Txt size="sm" weight="500">{label}</Txt>
      <Field value={filter} onChangeText={setFilter} placeholder={t("subagentFilterTools")} onSubmit={add} />
      <Row gap={8} wrap>
        {visible.map((tool) => {
          const checked = value.includes(tool);
          return (
            <Pressable
              key={tool}
              accessibilityRole="checkbox"
              accessibilityLabel={`${label}: ${tool}`}
              accessibilityState={{ checked }}
              onPress={() => onChange(checked ? value.filter((entry) => entry !== tool) : [...value, tool])}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, paddingHorizontal: 8 }}
            >
              <View style={{ width: 17, height: 17, borderRadius: 3, borderWidth: 1, borderColor: checked ? theme.colors.accent : theme.colors.border, backgroundColor: checked ? theme.colors.accent : theme.colors.surface1, alignItems: "center", justifyContent: "center" }}>
                {checked ? <Icon name="Check" size={13} color={theme.colors.accentForeground} /> : null}
              </View>
              <Txt size="sm" mono>{tool}</Txt>
            </Pressable>
          );
        })}
      </Row>
      {canAdd ? <Button small variant="outline" icon="Plus" label={t("addNamed", { name })} onPress={add} /> : null}
    </Stack>
  );
}

export function SubagentCreateForm({ scope, cwd }: { scope: ScopeName; cwd: string }) {
  const { t } = usePiTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(INITIAL);
  const set = <K extends keyof typeof INITIAL>(key: K, value: (typeof INITIAL)[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const create = useRpcMutation(subagentCreateRpc, {
    invalidates: [subagentListRpc.name],
    success: () => t("subagentCreated"),
    onSuccess: () => setDraft(INITIAL),
  });
  const turns = draft.maxTurns.trim();
  const parsed = subagentDefinition.safeParse({
    ...draft,
    model: draft.model.trim() || "inherit",
    tools: draft.toolMode === "all" ? null : draft.toolMode === "none" ? [] : draft.tools,
    disallowedTools: draft.disallowedTools,
    maxTurns: turns === "" ? undefined : /^\d+$/.test(turns) ? Number(turns) : NaN,
  });
  const errors = parsed.success ? {} : parsed.error.flatten().fieldErrors;
  const choices = <T extends string>(values: readonly T[]) =>
    values.map((value) => ({ value, label: value === "inherit" ? t("inherit") : value }));
  const scopeLabel = scope === "project" ? t("subagentProject") : t("global");
  return (
    <Section
      title={t("subagentCreateTitle")}
      description={t("subagentCreateScope", { scope: scopeLabel })}
      right={<Button small label={open ? t("close") : t("create")} icon={open ? "X" : "Plus"} disabled={create.isPending} onPress={() => setOpen(!open)} />}
    >
      {create.data ? <Notice tone="success" title={t("subagentCreated")}>{create.data.path}</Notice> : null}
      {open ? (
        <Card>
          <Stack gap={12}>
            <Field label={t("name")} value={draft.name} onChangeText={(value) => set("name", value)} placeholder="reviewer" error={draft.name && errors.name ? t("subagentNameError") : null} />
            <Field label={t("description")} value={draft.description} onChangeText={(value) => set("description", value)} multiline minHeight={64} />
            <Field label={t("model")} value={draft.model} onChangeText={(value) => set("model", value)} placeholder={t("inherit")} hint={t("subagentModelHelp")} error={errors.model ? t("subagentModelHelp") : null} mono />
            <Chips label={t("thinking")} options={choices(SUBAGENT_THINKING)} value={draft.thinking} onChange={(value) => set("thinking", value)} />
            <Chips
              label={t("tools")}
              options={[{ value: "all", label: t("subagentAllTools") }, { value: "selected", label: t("subagentSelectedTools") }, { value: "none", label: t("noTools") }]}
              value={draft.toolMode}
              onChange={(value) => set("toolMode", value)}
            />
            {draft.toolMode === "selected" ? <ToolChecklist label={t("subagentSelectedTools")} value={draft.tools} onChange={(value) => set("tools", value)} /> : null}
            <ToolChecklist label={t("subagentDeniedTools")} value={draft.disallowedTools} onChange={(value) => set("disallowedTools", value)} />
            <Field label={t("subagentMaxTurns")} hint={t("subagentMaxTurnsHelp")} value={draft.maxTurns} onChangeText={(value) => set("maxTurns", value)} error={errors.maxTurns ? t("subagentsInvalidLimits") : null} />
            <Chips label={t("subagentPromptMode")} options={[{ value: "append", label: t("subagentAppend") }, { value: "replace", label: t("subagentReplace") }]} value={draft.systemPromptMode} onChange={(value) => set("systemPromptMode", value)} />
            <Chips label={t("subagentExposure")} options={[{ value: "inherit", label: t("inherit") }, { value: "direct", label: t("subagentDirect") }, { value: "deferred", label: t("subagentDeferred") }]} value={draft.exposure} onChange={(value) => set("exposure", value)} />
            <Field label={t("subagentPrompt")} value={draft.prompt} onChangeText={(value) => set("prompt", value)} multiline minHeight={140} />
            {create.error ? <ErrorBox error={create.error} /> : null}
            <Row justify="flex-end">
              <Button label={t("create")} variant="primary" busy={create.isPending} disabled={!parsed.success || (draft.toolMode === "selected" && draft.tools.length === 0)} onPress={() => parsed.success && create.mutate({ scope, cwd: cwd || undefined, agent: parsed.data })} />
            </Row>
          </Stack>
        </Card>
      ) : null}
    </Section>
  );
}
