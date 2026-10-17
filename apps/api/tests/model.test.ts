import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { describe, expect, it } from "vitest";
import { DEFAULT_MODELS, apiKeyFor, createModel } from "../src/agent/model.js";

const keys = { anthropic: "a", google: "g", nvidia: "n" };

describe("createModel", () => {
  it("builds the right chat model for each provider", () => {
    expect(createModel({ provider: "anthropic", keys })).toBeInstanceOf(ChatAnthropic);
    expect(createModel({ provider: "gemini", keys })).toBeInstanceOf(ChatGoogleGenerativeAI);
    expect(createModel({ provider: "nvidia", keys })).toBeInstanceOf(ChatOpenAI);
  });

  it("uses each provider's own key", () => {
    expect(apiKeyFor({ provider: "gemini", keys })).toBe("g");
    expect(apiKeyFor({ provider: "nvidia", keys: { anthropic: "a" } })).toBeUndefined();
  });

  it("lets LLM_MODEL override the default", () => {
    const m = createModel({ provider: "nvidia", model: "custom/model", keys }) as ChatOpenAI;
    expect(m.model).toBe("custom/model");
    expect((createModel({ provider: "nvidia", keys }) as ChatOpenAI).model).toBe(DEFAULT_MODELS.nvidia);
  });

  it("points NVIDIA at its OpenAI-compatible endpoint", () => {
    const m = createModel({ provider: "nvidia", keys }) as any;
    expect(JSON.stringify(m.clientConfig ?? m.lc_kwargs ?? {})).toContain("integrate.api.nvidia.com");
  });
});
