import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";

export type Provider = "anthropic" | "gemini" | "nvidia";

/** Default models. Provider model names change often, so override with LLM_MODEL when needed. */
export const DEFAULT_MODELS: Record<Provider, string> = {
  anthropic: "claude-sonnet-5-5",
  gemini: "gemini-flash-latest",
  nvidia: "meta/llama-3.3-70b-instruct",
};

export const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

export interface ModelSettings {
  provider: Provider;
  model?: string;
  keys: { anthropic?: string; google?: string; nvidia?: string };
}

export function apiKeyFor(s: ModelSettings): string | undefined {
  return { anthropic: s.keys.anthropic, gemini: s.keys.google, nvidia: s.keys.nvidia }[s.provider];
}

export const keyNameFor = (p: Provider) => ({ anthropic: "ANTHROPIC_API_KEY", gemini: "GOOGLE_API_KEY", nvidia: "NVIDIA_API_KEY" })[p];

/**
 * LangChain gives every provider the same chat-model interface, so the agent graph never
 * needs to know which one it is talking to. The model must support tool calling.
 */
export function createModel(s: ModelSettings): BaseChatModel {
  const model = s.model ?? DEFAULT_MODELS[s.provider];
  const apiKey = apiKeyFor(s) ?? "missing-key";
  switch (s.provider) {
    case "anthropic":
      return new ChatAnthropic({ model, apiKey, maxTokens: 1000, maxRetries: 0 });
    case "gemini":
      return new ChatGoogleGenerativeAI({ model, apiKey, maxOutputTokens: 1000, maxRetries: 0 });
    case "nvidia":
      // NVIDIA's hosted endpoints speak the OpenAI API, so the OpenAI client works with a different base URL.
      return new ChatOpenAI({ model, apiKey, maxTokens: 1000, maxRetries: 0, configuration: { baseURL: NVIDIA_BASE_URL } });
  }
}
