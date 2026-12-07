import { pluginSettings, type PluginSettingsValues } from "../shared/contracts";

let settings = pluginSettings.schema.parse({});

export function currentSettings(): PluginSettingsValues {
  return settings;
}

export function applySettings(values: PluginSettingsValues): void {
  settings = values;
}
