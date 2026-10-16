import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { runAgent, FALLBACK_REPLY, type LLM } from "../src/agent/agent.js";
import { BookingRepo } from "../src/services/bookings.js";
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

describe("runAgent", () => {
  it("runs a tool and returns the final text", async () => {
    const bookings = new BookingRepo("Asia/Kolkata");
    const llm = scripted([
      msg([toolUse("t1", "book_appointment", { service_id: "haircut", date: "2026-10-17", time: "11:00", customer_name: "Asha" })]),
      msg([text("Booked!")]),
    ]);
    const reply = await runAgent({ userId: "911", text: "book me", llm, store: new ChatStore(), bookings, now: NOW });
    expect(reply).toBe("Booked!");
    expect(bookings.listForPhone("911")).toHaveLength(1);
  });

  it("books for the WhatsApp sender, never a phone supplied by the model", async () => {
    const bookings = new BookingRepo("Asia/Kolkata");
    const llm = scripted([
      msg([toolUse("t1", "book_appointment", { service_id: "haircut", date: "2026-10-17", time: "11:00", customer_name: "A", phone: "999" })]),
      msg([text("ok")]),
    ]);
    await runAgent({ userId: "911", text: "x", llm, store: new ChatStore(), bookings, now: NOW });
    expect(bookings.listForPhone("999")).toHaveLength(0);
    expect(bookings.listForPhone("911")).toHaveLength(1);
  });

  it("feeds tool errors back to the model instead of crashing", async () => {
    const llm = scripted([
      msg([toolUse("t1", "check_availability", { date: "not-a-date" })]),
      msg([text("Sorry, what date?")]),
    ]);
    const reply = await runAgent({ userId: "911", text: "x", llm, store: new ChatStore(), bookings: new BookingRepo(), now: NOW });
    expect(reply).toBe("Sorry, what date?");
  });

  it("stops looping after the step cap", async () => {
    const llm = scripted([msg([toolUse("t1", "list_services", {})])]);
    const store = new ChatStore();
    const reply = await runAgent({ userId: "911", text: "x", llm, store, bookings: new BookingRepo(), now: NOW });
    expect(reply).toBe(FALLBACK_REPLY);
  });
});
