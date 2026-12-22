import { AIMessage, HumanMessage, SystemMessage, trimMessages, type BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { RunnableConfig } from "@langchain/core/runnables";
import { END, GraphRecursionError, MemorySaver, type BaseCheckpointSaver, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph";
import { ToolNode, toolsCondition } from "@langchain/langgraph/prebuilt";
import { config as appConfig } from "../config.js";
import { logger, maskPhone, safeErrorFields } from "../logger.js";
import type { Services } from "../services/index.js";
import { localNow } from "../services/time.js";
import { systemPrompt } from "./prompts.js";
import { createLangChainTools } from "./tools.js";

export const FALLBACK_REPLY = "Sorry, I hit a problem. A team member will follow up with you shortly.";

/** One agent step = model call + tool run, so 6 steps is roughly 5 tool rounds plus the final answer. */
const RECURSION_LIMIT = 12;
const MAX_HISTORY_MESSAGES = 30;
export const MODEL_CALL_TIMEOUT_MS = 18_000;
export const AGENT_DEADLINE_MS = 38_000;
const MAX_MODEL_RETRIES = 2;
const MODEL_RETRY_DELAY_MS = 200;

export interface SupportAgent {
  reply(userId: string, text: string, now?: Date, deadlineAt?: number): Promise<string>;
}

class ModelCallTimeoutError extends Error {
  constructor() {
    super("Model call timed out");
    this.name = "TimeoutError";
  }
}

class AgentDeadlineError extends Error {
  constructor() {
    super("Agent deadline exceeded");
    this.name = "TimeoutError";
  }
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const value = error as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } };
  if (typeof value.status === "number") return value.status;
  if (typeof value.statusCode === "number") return value.statusCode;
  return typeof value.response?.status === "number" ? value.response.status : undefined;
}

function isTimeout(error: unknown): boolean {
  if (error instanceof ModelCallTimeoutError || error instanceof AgentDeadlineError) return true;
  if (typeof error !== "object" || error === null) return false;
  const value = error as { name?: unknown; code?: unknown };
  return value.name === "TimeoutError" || value.name === "AbortError" || value.code === "ETIMEDOUT" || value.code === "ECONNABORTED";
}

function isRetryableModelError(error: unknown): boolean {
  const status = statusOf(error);
  return isTimeout(error) || status === 429 || status === 503;
}

async function invokeWithTimeout<T>(invoke: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  if (timeoutMs <= 0) throw new ModelCallTimeoutError();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ModelCallTimeoutError());
    }, timeoutMs);
  });
  try {
    return await Promise.race([invoke(controller.signal), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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

export function createSupportAgent(deps: {
  model: BaseChatModel;
  fallbackModel?: BaseChatModel;
  services: Services;
  checkpointer?: BaseCheckpointSaver;
  modelCallTimeoutMs?: number;
  agentDeadlineMs?: number;
}): SupportAgent {
  const { model, fallbackModel, services } = deps;
  const tools = createLangChainTools(services);
  const modelWithTools = model.bindTools!(tools);
  const fallbackWithTools = fallbackModel?.bindTools!(tools);
  // Per-customer conversation memory. Production passes a Postgres checkpointer; tests use RAM.
  const checkpointer = deps.checkpointer ?? new MemorySaver();

  // NODE 1: ask the model what to do next (answer, or call a tool).
  async function callModel(state: typeof MessagesAnnotation.State, runConfig?: RunnableConfig) {
    const now = runConfig?.configurable?.now ? new Date(runConfig.configurable.now) : new Date();
    const deadlineAt = Number(runConfig?.configurable?.deadlineAt ?? Number.POSITIVE_INFINITY);
    const recent = await trimMessages(state.messages, {
      strategy: "last",
      maxTokens: MAX_HISTORY_MESSAGES,
      tokenCounter: (msgs) => msgs.length,
      startOn: "human",
    });
    const system = new SystemMessage(systemPrompt(appConfig.COMPANY_NAME, localNow(now, appConfig.BUSINESS_TZ).date));
    const input = [system, ...recent];
    let activeModel = modelWithTools;
    let usingFallback = false;
    let retries = 0;
    let response: BaseMessage;

    while (true) {
      const remainingMs = deadlineAt - Date.now();
      try {
        response = await invokeWithTimeout(
          (signal) => activeModel.invoke(input, { ...runConfig, signal }),
          Math.min(deps.modelCallTimeoutMs ?? MODEL_CALL_TIMEOUT_MS, remainingMs),
        );
        break;
      } catch (err) {
        if (!isRetryableModelError(err) || retries >= MAX_MODEL_RETRIES || Date.now() >= deadlineAt) throw err;

        retries += 1;
        const status = statusOf(err);
        const timedOut = isTimeout(err);
        if (!usingFallback && fallbackWithTools && (status === 503 || timedOut)) {
          activeModel = fallbackWithTools;
          usingFallback = true;
        }
        logger.warn({
          ...safeErrorFields(err),
          userId: maskPhone(String(runConfig?.configurable?.phone ?? "")),
          retry: retries,
          model: usingFallback ? "fallback" : "primary",
        }, "model call retrying");

        const delay = Math.min(MODEL_RETRY_DELAY_MS, Math.max(0, deadlineAt - Date.now()));
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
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
    async reply(userId, text, now = new Date(), requestedDeadlineAt?: number) {
      const deadlineAt = Math.min(Date.now() + (deps.agentDeadlineMs ?? AGENT_DEADLINE_MS), requestedDeadlineAt ?? Number.POSITIVE_INFINITY);
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const run = (async () => {
        if (appConfig.DEMO_MODE) await services.orders.ensureDemoData(userId, now);
        const result = await graph.invoke(
          { messages: [new HumanMessage(text)] },
          {
            recursionLimit: RECURSION_LIMIT,
            configurable: { thread_id: userId, phone: userId, now: now.toISOString(), deadlineAt },
          },
        );
        const last = result.messages[result.messages.length - 1];
        return (last instanceof AIMessage ? textOf(last) : "") || FALLBACK_REPLY;
      })();
      const timeout = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => reject(new AgentDeadlineError()), Math.max(0, deadlineAt - Date.now()));
      });
      try {
        return await Promise.race([run, timeout]);
      } catch (err) {
        logger.error({
          ...safeErrorFields(err),
          userId: maskPhone(userId),
          recursionLimit: err instanceof GraphRecursionError,
        }, "agent run failed");
        const cleanup = () => checkpointer.deleteThread(userId).catch((cleanupError) => {
          logger.error({ ...safeErrorFields(cleanupError), userId: maskPhone(userId) }, "agent thread cleanup failed");
        });
        if (err instanceof AgentDeadlineError) {
          void run.then(cleanup, cleanup);
        } else {
          void cleanup();
        }
        return FALLBACK_REPLY;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    },
  };
}
