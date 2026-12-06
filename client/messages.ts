import { defineTranslations, useTranslation } from "@getpaseo/plugin/client";
import en from "./locales/en.json";
import zhCN from "./locales/zh-CN.json";
import { chatTranslations } from "./chat-translations";

export const messages = defineTranslations({ resources: { en, "zh-CN": zhCN, ...chatTranslations } });

export function usePiTranslation() {
  return useTranslation(messages);
}

export type PiMessageKey = keyof typeof en;
export type PiTranslate = ReturnType<typeof usePiTranslation>["t"];
