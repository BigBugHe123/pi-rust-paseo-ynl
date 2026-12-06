import type { CUSTOM_MODEL_APIS } from "../shared/contracts";

type ModelProvider = {
  label: string;
  api: (typeof CUSTOM_MODEL_APIS)[number];
  baseUrl: string;
};

export const modelProviders: Record<string, ModelProvider> = {
  openai: { label: "OpenAI", api: "openai-responses", baseUrl: "https://api.openai.com/v1" },
  anthropic: {
    label: "Anthropic",
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
  },
  google: {
    label: "Google Gemini",
    api: "google-generative-ai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  },
  openrouter: {
    label: "OpenRouter",
    api: "openai-completions",
    baseUrl: "https://openrouter.ai/api/v1",
  },
  deepseek: { label: "DeepSeek", api: "openai-completions", baseUrl: "https://api.deepseek.com" },
  groq: { label: "Groq", api: "openai-completions", baseUrl: "https://api.groq.com/openai/v1" },
  xai: { label: "xAI", api: "openai-responses", baseUrl: "https://api.x.ai/v1" },
  together: {
    label: "Together AI",
    api: "openai-completions",
    baseUrl: "https://api.together.ai/v1",
  },
  cerebras: { label: "Cerebras", api: "openai-completions", baseUrl: "https://api.cerebras.ai/v1" },
  fireworks: {
    label: "Fireworks AI",
    api: "openai-completions",
    baseUrl: "https://api.fireworks.ai/inference/v1",
  },
  moonshotai: {
    label: "Moonshot AI",
    api: "openai-completions",
    baseUrl: "https://api.moonshot.ai/v1",
  },
  ollama: { label: "Ollama", api: "openai-completions", baseUrl: "http://127.0.0.1:11434/v1" },
};
