import { SettingsSwitch } from "@getpaseo/plugin/client/ui";
import {
  CUSTOM_MODEL_DEFAULT_CONTEXT,
  CUSTOM_MODEL_DEFAULT_MAX_TOKENS,
  MODEL_COST_FIELDS,
  type DiscoveredModel,
} from "../shared/contracts";
import { THINKING_LEVELS } from "../shared/workflow";
import { usePiTranslation } from "./messages";
import { Field, Row, Stack, Txt } from "./ui";

type ModelCapabilities = {
  contextWindow: string;
  maxTokens: string;
  reasoning: boolean;
  imageInput: boolean;
};

type CostField = (typeof MODEL_COST_FIELDS)[number];
type ThinkingLevel = (typeof THINKING_LEVELS)[number];
type ThinkingMap = NonNullable<DiscoveredModel["thinkingLevelMap"]>;
export type ModelCostDraft = Partial<Record<CostField, string>>;
export type ModelThinkingDraft = Partial<Record<ThinkingLevel, string>>;

const COST_LABELS = {
  input: "customModelCostInput",
  output: "customModelCostOutput",
  cacheRead: "customModelCostCacheRead",
  cacheWrite: "customModelCostCacheWrite",
} as const;

export function modelThinkingDraft(map?: ThinkingMap): ModelThinkingDraft {
  return Object.fromEntries(
    Object.entries(map ?? {}).map(([level, value]) => [level, value ?? "-"]),
  );
}

export function modelThinkingMap(draft: ModelThinkingDraft): ThinkingMap {
  const map: ThinkingMap = {};
  for (const level of THINKING_LEVELS) {
    const value = draft[level]?.trim();
    if (value) map[level] = value === "-" ? null : value;
  }
  return map;
}

export function modelCost(
  draft: ModelCostDraft,
  initial: ModelCostDraft = {},
): Partial<Record<CostField, number>> | undefined {
  const cost: Partial<Record<CostField, number>> = {};
  for (const key of MODEL_COST_FIELDS) {
    const value = draft[key]?.trim() ?? "";
    if (value !== (initial[key] ?? "")) cost[key] = Number(value);
  }
  return Object.keys(cost).length ? cost : undefined;
}

export function ModelCapabilityFields({
  model,
  onChange,
  outputTooLarge,
}: {
  model: ModelCapabilities;
  onChange: (change: Partial<ModelCapabilities>) => void;
  outputTooLarge?: boolean;
}) {
  const { t } = usePiTranslation();
  return (
    <>
      <Row gap={12} wrap>
        <Field
          label={t("customModelContext")}
          value={model.contextWindow}
          onChangeText={(contextWindow) => onChange({ contextWindow })}
          placeholder={String(CUSTOM_MODEL_DEFAULT_CONTEXT)}
        />
        <Field
          label={t("customModelOutput")}
          value={model.maxTokens}
          onChangeText={(maxTokens) => onChange({ maxTokens })}
          placeholder={String(CUSTOM_MODEL_DEFAULT_MAX_TOKENS)}
          error={outputTooLarge ? t("customModelOutputTooLarge") : undefined}
        />
      </Row>
      <SettingsSwitch
        label={t("customModelReasoning")}
        value={model.reasoning}
        onValueChange={(reasoning) => onChange({ reasoning })}
      />
      <SettingsSwitch
        label={t("customModelImages")}
        value={model.imageInput}
        onValueChange={(imageInput) => onChange({ imageInput })}
      />
    </>
  );
}

export function ModelTuningFields({
  reasoning,
  thinking,
  cost,
  onThinkingChange,
  onCostChange,
}: {
  reasoning: boolean;
  thinking: ModelThinkingDraft;
  cost: ModelCostDraft;
  onThinkingChange: (thinking: ModelThinkingDraft) => void;
  onCostChange: (cost: ModelCostDraft) => void;
}) {
  const { t } = usePiTranslation();
  return (
    <>
      {reasoning ? (
        <Stack gap={8}>
          <Txt weight="600">{t("customModelThinkingMap")}</Txt>
          <Txt tone="muted">{t("customModelThinkingHint")}</Txt>
          <Row gap={10} wrap>
            {THINKING_LEVELS.map((level) => (
              <Field
                key={level}
                label={level}
                value={thinking[level] ?? ""}
                placeholder={
                  level === "xhigh" || level === "max"
                    ? t("customModelThinkingExample", { level })
                    : level
                }
                onChangeText={(value) => onThinkingChange({ ...thinking, [level]: value })}
              />
            ))}
          </Row>
        </Stack>
      ) : null}
      <Txt weight="600">{t("customModelPricing")}</Txt>
      <Row gap={10} wrap>
        {MODEL_COST_FIELDS.map((key) => (
          <Field
            key={key}
            label={t(COST_LABELS[key])}
            value={cost[key] ?? ""}
            placeholder="0"
            onChangeText={(value) => onCostChange({ ...cost, [key]: value })}
          />
        ))}
      </Row>
    </>
  );
}
