import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { runAgent, FALLBACK_REPLY, type LLM } from "../src/agent/agent.js";
import { createServices } from "../src/services/index.js";
import { ChatStore } from "../src/store/chatStore.js";

const NOW = new Date("2026-10-16T05:00:00Z");
const msg = (content: Anthropic.ContentBlock[]) => ({ content }) as Anthropic.Message;
const text = (t: string) => ({ type: "text", text: t, citations: null }) as Anthropic.TextBlock;
const toolUse = (id: string, name: string, input: object) =>
  ({ type: "tool_use", id, name, input }) as Anthropic.ToolUseBlock;

function scripted(responses: Anthropic.Message[]): LLM {
  let i = 0;
  return { messages: { create: async () => responses[i++] ?? responses[responses.length - 1] } };
}

const run = (llm: LLM, services = createServices("Asia/Kolkata"), userId = "911") =>
  runAgent({ userId, text: "hi", llm, store: new ChatStore(), services, now: NOW }).then((reply) => ({ reply, services }));

describe("runAgent", () => {
  it("runs tools and returns the final text", async () => {
    const llm = scripted([
      msg([toolUse("t1", "check_refund_eligibility", { order_id: "ORD-1001" })]),
      msg([text("Yes, that order is eligible.")]),
    ]);
    const { reply } = await run(llm);
    expect(reply).toBe("Yes, that order is eligible.");
  });

  it("creates tickets for the WhatsApp sender, never a phone supplied by the model", async () => {
    const llm = scripted([
      msg([toolUse("t1", "create_ticket", { category: "refund", subject: "Refund request", description: "Earbuds are faulty", order_id: "ORD-1001", phone: "999" })]),
      msg([text("Ticket created.")]),
    ]);
    const { services } = await run(llm);
    expect(services.tickets.listForPhone("911")).toHaveLength(1);
    expect(services.tickets.listForPhone("999")).toHaveLength(0);
  });

  it("resolves a refund end to end through the agent tools", async () => {
    const llm = scripted([
      msg([toolUse("t1", "request_refund", { order_id: "ORD-1001", reason: "Earbuds stopped working", phone: "999" })]),
      msg([text("Your refund is approved.")]),
    ]);
    const { reply, services } = await run(llm);
    expect(reply).toBe("Your refund is approved.");
    expect(services.refunds.listForPhone("911")[0].status).toBe("approved");
    expect(services.refunds.listForPhone("999")).toHaveLength(0);
  });

  it("returns business-rule failures to the model", async () => {
    const llm = scripted([
      msg([toolUse("t1", "cancel_order", { order_id: "ORD-1002", reason: "Changed my mind" })]),
      msg([text("That order already shipped, so I can't cancel it.")]),
    ]);
    const { reply, services } = await run(llm);
    expect(reply).toContain("already shipped");
    expect(services.orders.listForPhone("911").find((o) => o.id === "ORD-1002")?.status).toBe("shipped");
  });

  it("refuses tickets for orders the customer does not own", async () => {
    const services = createServices("Asia/Kolkata");
    services.orders.ensureDemoData("911", NOW);
    const llm = scripted([
      msg([toolUse("t1", "create_ticket", { category: "refund", subject: "Refund request", description: "Not my order", order_id: "ORD-1001" })]),
      msg([text("I can't find that order.")]),
    ]);
    await run(llm, services, "922");
    expect(services.tickets.listForPhone("922")).toHaveLength(0);
  });

  it("feeds validation errors back to the model instead of crashing", async () => {
    const llm = scripted([
      msg([toolUse("t1", "create_ticket", { category: "nonsense", subject: "x", description: "y" })]),
      msg([text("Could you tell me more about the issue?")]),
    ]);
    const { reply, services } = await run(llm);
    expect(reply).toBe("Could you tell me more about the issue?");
    expect(services.tickets.listForPhone("911")).toHaveLength(0);
  });

  it("stops looping after the step cap", async () => {
    const { reply } = await run(scripted([msg([toolUse("t1", "list_my_orders", {})])]));
    expect(reply).toBe(FALLBACK_REPLY);
  });
});
