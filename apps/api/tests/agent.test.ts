import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ChatResult } from "@langchain/core/outputs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/db/client.js";
import { FALLBACK_REPLY, createSupportAgent } from "../src/agent/graph.js";
import { createServices, type Services } from "../src/services/index.js";
import { createTestDb, resetDb } from "./helpers/testDb.js";

const NOW = new Date("2026-10-16T05:00:00Z");

/** A fake chat model that replays scripted replies, so the whole graph runs offline. */
class ScriptedModel extends BaseChatModel {
  calls: BaseMessage[][] = [];
  private i = 0;
  constructor(private script: Array<AIMessage | Error | (() => Promise<AIMessage>)>) {
    super({ maxRetries: 0 });
  }
  _llmType() {
    return "scripted";
  }
  bindTools(): any {
    return this;
  }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.calls.push(messages);
    const step = this.script[Math.min(this.i++, this.script.length - 1)];
    if (step instanceof Error) throw step;
    const message = typeof step === "function" ? await step() : step;
    return { generations: [{ message, text: typeof message.content === "string" ? message.content : "" }] };
  }
}

const say = (text: string) => new AIMessage(text);
const callTool = (name: string, args: Record<string, unknown>, id = "t1") =>
  new AIMessage({ content: "", tool_calls: [{ id, name, args, type: "tool_call" }] });

let db: Db;
let services: Services;

beforeAll(async () => {
  db = await createTestDb();
  services = createServices(db, "Asia/Kolkata", 3000);
});
beforeEach(() => resetDb(db));
afterAll(() => db.close());

function setup(script: AIMessage[], userId = "911") {
  const model = new ScriptedModel(script);
  const agent = createSupportAgent({ model, services });
  return { model, ask: (text: string, uid = userId) => agent.reply(uid, text, NOW), agent };
}

describe("support agent (LangGraph)", () => {
  it("runs a tool and returns the final text", async () => {
    const { ask, model } = setup([callTool("check_refund_eligibility", { order_id: "ORD-1001" }), say("Yes, that order is eligible.")]);
    expect(await ask("can I get a refund?")).toBe("Yes, that order is eligible.");
    const toolResult = model.calls[1].find((m) => m.getType() === "tool");
    expect(String(toolResult?.content)).toContain("eligible");
  });

  it("resolves a refund for the WhatsApp sender, never a phone supplied by the model", async () => {
    const { ask } = setup([
      callTool("request_refund", { order_id: "ORD-1001", reason: "Earbuds stopped working", phone: "999" }),
      say("Your refund is approved."),
    ]);
    expect(await ask("refund please")).toBe("Your refund is approved.");
    expect((await services.refunds.listForPhone("911"))[0].status).toBe("approved");
    expect(await services.refunds.listForPhone("999")).toHaveLength(0);
  });

  it("returns business-rule failures to the model", async () => {
    const { ask, model } = setup([
      callTool("cancel_order", { order_id: "ORD-1002", reason: "Changed my mind" }),
      say("That order already shipped, so I can't cancel it."),
    ]);
    expect(await ask("cancel my order")).toContain("already shipped");
    expect(String(model.calls[1].find((m) => m.getType() === "tool")?.content)).toContain("Error:");
    expect((await services.orders.listForPhone("911")).find((o) => o.id === "ORD-1002")?.status).toBe("shipped");
  });

  it("feeds invalid tool input back to the model instead of crashing", async () => {
    const { ask } = setup([
      callTool("create_ticket", { category: "nonsense", subject: "x", description: "y" }),
      say("Could you tell me more about the issue?"),
    ]);
    expect(await ask("something is wrong")).toBe("Could you tell me more about the issue?");
    expect(await services.tickets.listForPhone("911")).toHaveLength(0);
  });

  it("will not touch another customer's order", async () => {
    const { ask } = setup([
      callTool("request_refund", { order_id: "ORD-1001", reason: "Not my order but try" }),
      say("I can't find that order."),
    ], "922");
    await services.orders.ensureDemoData("911", NOW); // ORD-1001 belongs to 911, so 922 must not be able to refund it
    await ask("refund ORD-1001");
    expect(await services.refunds.listForPhone("922")).toHaveLength(0);
  });

  it("remembers the conversation per customer", async () => {
    const { ask, model } = setup([say("Hello!"), say("Still here.")]);
    await ask("hi");
    await ask("anyone there?");
    const secondCall = model.calls[1];
    expect(secondCall.filter((m) => m.getType() === "human")).toHaveLength(2);
  });

  it("keeps customers' conversations separate", async () => {
    const { ask, model } = setup([say("Hi A"), say("Hi B")]);
    await ask("I am A", "911");
    await ask("I am B", "922");
    expect(model.calls[1].filter((m) => m.getType() === "human")).toHaveLength(1);
  });

  it("uses the fallback model on a 503 without retrying any tool", async () => {
    await services.orders.ensureDemoData("911", NOW);
    const unavailable = Object.assign(new Error("service unavailable"), { status: 503 });
    const primary = new ScriptedModel([
      callTool("request_refund", { order_id: "ORD-1001", reason: "Product stopped working" }),
      unavailable,
    ]);
    const fallback = new ScriptedModel([say("Your refund request was submitted.")]);
    const requestRefund = vi.spyOn(services.resolution, "requestRefund");
    const agent = createSupportAgent({ model: primary, fallbackModel: fallback, services });

    try {
      expect(await agent.reply("911", "refund please", NOW)).toBe("Your refund request was submitted.");
      expect(fallback.calls).toHaveLength(1);
      expect(requestRefund).toHaveBeenCalledTimes(1);
      expect(await services.refunds.listForPhone("911")).toHaveLength(1);
    } finally {
      requestRefund.mockRestore();
    }
  });

  it("uses the fallback model when a model call times out", async () => {
    const primary = new ScriptedModel([() => new Promise<AIMessage>(() => undefined)]);
    const fallback = new ScriptedModel([say("I can help with that.")]);
    const agent = createSupportAgent({ model: primary, fallbackModel: fallback, services, modelCallTimeoutMs: 10 });

    expect(await agent.reply("911", "hello", NOW)).toBe("I can help with that.");
    expect(primary.calls).toHaveLength(1);
    expect(fallback.calls).toHaveLength(1);
  });

  it("stops looping after the step cap and recovers on the next message", async () => {
    const { ask } = setup([callTool("list_my_orders", {})]);
    expect(await ask("hello")).toBe(FALLBACK_REPLY);
    expect(await ask("hello again")).toBe(FALLBACK_REPLY); // thread was reset, no crash
  });
});
