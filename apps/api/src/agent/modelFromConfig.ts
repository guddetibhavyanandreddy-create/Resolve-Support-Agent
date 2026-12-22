import { config } from "../config.js";
import { apiKeyFor, createModel, type ModelSettings } from "./model.js";

export const settingsFromConfig = (): ModelSettings => ({
  provider: config.LLM_PROVIDER,
  model: config.LLM_MODEL,
  keys: { anthropic: config.ANTHROPIC_API_KEY, google: config.GOOGLE_API_KEY, nvidia: config.NVIDIA_API_KEY },
});

export const hasLlmKey = () => Boolean(apiKeyFor(settingsFromConfig()));
export const modelFromConfig = () => createModel(settingsFromConfig());
export const fallbackModelFromConfig = () => {
  const model = config.LLM_FALLBACK_MODEL?.trim();
  return model ? createModel({ ...settingsFromConfig(), model }) : undefined;
};
