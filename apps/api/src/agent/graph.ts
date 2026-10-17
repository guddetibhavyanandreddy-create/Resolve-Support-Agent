import { AIMessage, HumanMessage, SystemMessage, trimMessages, type BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { END, GraphRecursionError, MemorySaver, type BaseCheckpointSaver, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph";
import { ToolNode, toolsCondition } from "@langchain/langgraph/prebuilt";
import { config as appConfig } from "../config.js";
import { logger } from "../logger.js";
import type { Services } from "../services/index.js";
import { localNow } from "../services/time.js";
import { systemPrompt } from "./prompts.js";
import { createLangChainTools } from "./tools.js";

export const FALLBACK_REPLY = "Sorry, I hit a problem. A team member will follow up with you shortly.";

/** One agent step = model call + tool run, so 6 steps is roughly 5 tool rounds plus the final answer. */
const RECURSION_LIMIT = 12;
const MAX_HISTORY_MESSAGES = 30;

export interface SupportAgent {
  reply(userId: string, text: string, now?: Date): Promise<string>;
}

function textOf(message: BaseMessage | undefined): string {
  if (!message) return "";
  const c = message.content;
  if (typeof c === "string") return c.trim();
  return c
    .map((part) => (typeof part === "object" && part !== null && "text" in part ? String((part as { text: unknown }).text) : ""))
    .join("\n")
    .trim();
}

export function createSupportAgent(deps: { model: BaseChatModel; services: Services; checkpointer?: BaseCheckpointSaver }): SupportAgent {
  const { model, services } = deps;
  const tools = createLangChainTools(services);
  const modelWithTools = model.bindTools!(tools);
  // Per-customer conversation memory. Production passes a Postgres checkpointer; tests use RAM.
  const checkpointer = deps.checkpointer ?? new MemorySaver();

  // NODE 1: ask the model what to do next (answer, or call a tool).
  async function callModel(state: typeof MessagesAnnotation.State, runConfig?: { configurable?: Record<string, any> }) {
    const now = runConfig?.configurable?.now ? new Date(runConfig.configurable.now) : new Date();
    const recent = await trimMessages(state.messages, {
      strategy: "last",
      maxTokens: MAX_HISTORY_MESSAGES,
      tokenCounter: (msgs) => msgs.length,
      startOn: "human",
    });
    const system = new SystemMessage(systemPrompt(appConfig.COMPANY_NAME, localNow(now, appConfig.BUSINESS_TZ).date));
    const response = await modelWithTools.invoke([system, ...recent], runConfig as any);
    return { messages: [response] };
  }

  // The graph: START -> agent -> (tool calls? -> tools -> agent ...) -> END
  const graph = new StateGraph(MessagesAnnotation)
    .addNode("agent", callModel)
    .addNode("tools", new ToolNode(tools)) // runs the tools the model asked for; errors go back to the model
    .addEdge(START, "agent")
    .addConditionalEdges("agent", toolsCondition, ["tools", END])
    .addEdge("tools", "agent")
    .compile({ checkpointer });

  return {
    async reply(userId, text, now = new Date()) {
      if (appConfig.DEMO_MODE) await services.orders.ensureDemoData(userId, now);
      try {
        const result = await graph.invoke(
          { messages: [new HumanMessage(text)] },
          { recursionLimit: RECURSION_LIMIT, configurable: { thread_id: userId, phone: userId, now: now.toISOString() } },
        );
        const last = result.messages[result.messages.length - 1];
        return (last instanceof AIMessage ? textOf(last) : "") || FALLBACK_REPLY;
      } catch (err) {
        logger.error({ err, userId, recursionLimit: err instanceof GraphRecursionError }, "agent run failed");
        // A half-finished run can leave an unanswered tool call in memory; start the thread clean.
        await checkpointer.deleteThread(userId);
        return FALLBACK_REPLY;
      }
    },
  };
}
