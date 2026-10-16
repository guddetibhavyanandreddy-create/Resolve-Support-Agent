import type Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { logger } from "../logger.js";
import { localNow, type BookingRepo } from "../services/bookings.js";
import type { ChatStore } from "../store/chatStore.js";
import { systemPrompt } from "./prompts.js";
import { executeTool, toolDefinitions } from "./tools.js";

export interface LLM {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> };
}

export const FALLBACK_REPLY = "Sorry, I hit a problem. A team member will follow up with you shortly.";
const MAX_STEPS = 5;

export async function runAgent(opts: {
  userId: string;
  text: string;
  llm: LLM;
  store: ChatStore;
  bookings: BookingRepo;
  now?: Date;
}): Promise<string> {
  const { userId, text, llm, store, bookings } = opts;
  const now = opts.now ?? new Date();
  const history: Anthropic.MessageParam[] = [...store.getHistory(userId), { role: "user", content: text }];

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await llm.messages.create({
      model: config.ANTHROPIC_MODEL,
      max_tokens: 1000,
      system: systemPrompt(localNow(now, config.BUSINESS_TZ).date),
      tools: toolDefinitions,
      messages: history,
    });
    history.push({ role: "assistant", content: res.content });

    const calls = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (calls.length === 0) {
      store.saveHistory(userId, history);
      return res.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
    }

    const results: Anthropic.ToolResultBlockParam[] = calls.map((call) => {
      const out = executeTool(call.name, call.input, { phone: userId, bookings, now });
      logger.info({ userId, tool: call.name, ok: out.ok }, "tool call");
      return { type: "tool_result", tool_use_id: call.id, content: JSON.stringify(out.data), is_error: !out.ok };
    });
    history.push({ role: "user", content: results });
  }

  logger.warn({ userId }, "agent hit max steps");
  history.push({ role: "assistant", content: FALLBACK_REPLY });
  store.saveHistory(userId, history);
  return FALLBACK_REPLY;
}
