import { usePiTranslation } from "./messages";
import { Button, Field, Row, Stack } from "./ui";

export type HeaderRow = { name: string; value: string };

export function enteredHeaders(rows: readonly HeaderRow[]): HeaderRow[] {
  return rows.filter(({ name, value }) => name.trim() || value.trim());
}

export function HeaderFields({
  rows,
  onChange,
}: {
  rows: HeaderRow[];
  onChange: (rows: HeaderRow[]) => void;
}) {
  const { t } = usePiTranslation();
  const update = (index: number, key: "name" | "value") => (value: string) => {
    onChange(rows.map((header, i) => (i === index ? { ...header, [key]: value } : header)));
  };
  return (
    <Stack gap={8}>
      {rows.map(({ name, value }, index) => (
        <Row key={index} gap={8} wrap>
          <Field
            label={t("customModelHeaderName")}
            value={name}
            onChangeText={update(index, "name")}
          />
          <Field
            label={t("customModelHeaderValue")}
            value={value}
            secret
            onChangeText={update(index, "value")}
          />
          <Button
            label={t("remove")}
            variant="outline"
            onPress={() => onChange(rows.filter((_, i) => i !== index))}
          />
        </Row>
      ))}
      <Button
        label={t("customModelAddHeader")}
        variant="outline"
        disabled={rows.length >= 32}
        onPress={() => onChange([...rows, { name: "", value: "" }])}
      />
    </Stack>
  );
}
