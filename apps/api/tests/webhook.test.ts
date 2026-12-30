import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ChatResult } from "@langchain/core/outputs";
import { createSupportAgent, FALLBACK_REPLY, type SupportAgent } from "../src/agent/graph.js";
import { buildTextWebhook } from "../src/whatsapp/payload.js";
import { signPayload, verifySignature } from "../src/whatsapp/signature.js";
import { createServices } from "../src/services/index.js";
import type { Services } from "../src/services/index.js";
import { createTestDb } from "./helpers/testDb.js";

const SECRET = "test-app-secret";

/** config.ts reads the environment once at import, so each test sets env first and imports fresh. */
async function appWith(opts: {
  secret?: string;
  agent?: (text: string) => Promise<string>;
  sendFails?: boolean;
  beforeSend?: () => Promise<void>;
  services?: Services;
  supportAgent?: SupportAgent;
}) {
  vi.resetModules();
  vi.stubEnv("WA_APP_SECRET", opts.secret ?? "");
  vi.stubEnv("WA_VERIFY_TOKEN", "verify-me");
  const { createApp } = await import("../src/app.js");
  const { ChatStore } = await import("../src/store/chatStore.js");
  const sent: { to: string; body: string }[] = [];
  const app = createApp({
    agent: opts.supportAgent ?? { reply: async (_user: string, text: string) => (opts.agent ? opts.agent(text) : `echo: ${text}`) },
    store: new ChatStore(),
    services: opts.services ?? ({} as never),
    sender: {
      sendText: async (to: string, body: string) => {
        if (opts.sendFails) throw new Error("recipient not in allowed list");
        await opts.beforeSend?.();
        sent.push({ to, body });
      },
    },
  });
  return { app, sent };
}

async function appWithPersistentConversations(opts: Parameters<typeof appWith>[0] & {
  agentFactory?: (services: Services) => SupportAgent;
}) {
  const db = await createTestDb();
  const services = createServices(db, "Asia/Kolkata", 3000);
  const { agentFactory, ...appOptions } = opts;
  const supportAgent = agentFactory?.(services);
  const setup = await appWith({ ...appOptions, services, supportAgent });
  return { ...setup, services, db, close: () => db.close() };
}

class ScriptedModel extends BaseChatModel {
  private index = 0;
  constructor(private readonly script: AIMessage[]) {
    super({ maxRetries: 0 });
  }
  _llmType() {
    return "scripted";
  }
  bindTools(): any {
    return this;
  }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    void messages;
    const message = this.script[Math.min(this.index++, this.script.length - 1)];
    return { generations: [{ message, text: typeof message.content === "string" ? message.content : "" }] };
  }
}

const toolCall = (name: string, args: Record<string, unknown>) =>
  new AIMessage({ content: "", tool_calls: [{ id: "late-tool", name, args, type: "tool_call" }] });

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => vi.unstubAllEnvs());

describe("WhatsApp webhook", () => {
  it("answers Meta's verification handshake only for the right token", async () => {
    const { app } = await appWith({});
    const ok = await request(app).get("/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "555" });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe("555");
    await request(app).get("/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "1" }).expect(403);
  });

  it("rejects an unsigned or wrongly signed message when an app secret is set", async () => {
    const { app, sent } = await appWith({ secret: SECRET });
    const body = JSON.stringify(buildTextWebhook({ from: "911", text: "hi" }));
    await request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(401);
    await request(app).post("/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", signPayload(body, "wrong")).send(body).expect(401);
    expect(sent).toHaveLength(0);
  });

  it("accepts a correctly signed message, runs the agent and sends the reply", async () => {
    const { app, sent } = await appWith({ secret: SECRET });
    const body = JSON.stringify(buildTextWebhook({ from: "919876543210", text: "show my orders" }));
    await request(app).post("/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", signPayload(body, SECRET)).send(body).expect(200);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ to: "919876543210", body: "echo: show my orders" });
  });

  it("ignores a repeated delivery of the same message", async () => {
    const { app, sent } = await appWith({});
    const body = JSON.stringify(buildTextWebhook({ from: "911", text: "hi", messageId: "wamid.SAME" }));
    for (let i = 0; i < 2; i++) await request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(sent).toHaveLength(1);
  });

  it("sends the fallback reply when the agent fails", async () => {
    const { app, sent } = await appWith({ agent: async () => { throw new Error("model down"); } });
    await request(app).post("/webhook").set("Content-Type", "application/json").send(JSON.stringify(buildTextWebhook({ from: "911", text: "hi" }))).expect(200);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toContain("team member will follow up");
  });

  it("survives a failed send without crashing", async () => {
    const { app } = await appWith({ sendFails: true });
    const res = await request(app).post("/webhook").set("Content-Type", "application/json").send(JSON.stringify(buildTextWebhook({ from: "16315551181", text: "hi" })));
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 100)); // an unhandled rejection would fail the test run
  });

  it("retries a failed inbound message and finishes processed with one reply sent", async () => {
    let agentCalls = 0;
    let sendCalls = 0;
    const { app, sent, services, close } = await appWithPersistentConversations({
      agent: async (text) => {
        agentCalls += 1;
        if (agentCalls === 1) throw new Error("temporary model failure");
        return `reply: ${text}`;
      },
      beforeSend: async () => {
        sendCalls += 1;
        if (sendCalls === 1) throw new Error("temporary send failure");
      },
    });

    try {
      const body = JSON.stringify(buildTextWebhook({ from: "919876543210", text: "help", messageId: "wamid.RETRY" }));
      await request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200);
      await vi.waitFor(async () => {
        const [conversation] = await services.conversations.list();
        expect(conversation).toBeDefined();
        const messages = await services.conversations.messages(conversation.id);
        expect(messages.find((message) => message.sender === "customer")?.status).toBe("failed");
      });

      await request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200);
      await vi.waitFor(async () => {
        const [conversation] = await services.conversations.list();
        const messages = await services.conversations.messages(conversation.id);
        expect(messages.find((message) => message.sender === "customer")?.status).toBe("processed");
        expect(sent).toHaveLength(1);
      });

      expect(agentCalls).toBe(2);
      expect(sent).toEqual([{ to: "919876543210", body: "reply: help" }]);
    } finally {
      await close();
    }
  });

  it("allows only one simultaneous claim and sends only one reply", async () => {
    let agentCalls = 0;
    const { app, sent, services, close } = await appWithPersistentConversations({
      agent: async (text) => {
        agentCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 50));
        return `reply: ${text}`;
      },
    });

    try {
      const body = JSON.stringify(buildTextWebhook({ from: "919876543210", text: "help", messageId: "wamid.CONCURRENT" }));
      await Promise.all([
        request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200),
        request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200),
      ]);
      await vi.waitFor(() => expect(sent).toHaveLength(1));

      const [conversation] = await services.conversations.list();
      const messages = await services.conversations.messages(conversation.id);
      expect(agentCalls).toBe(1);
      expect(sent).toEqual([{ to: "919876543210", body: "reply: help" }]);
      expect(messages.filter((message) => message.sender === "customer")).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it("marks inbound messages processed without invoking the bot during human takeover", async () => {
    let agentCalls = 0;
    const phone = "919876543211";
    const { app, sent, services, close } = await appWithPersistentConversations({
      agent: async () => {
        agentCalls += 1;
        return "bot reply";
      },
    });

    try {
      const existing = await services.conversations.claimInbound(phone, "wamid.BEFORE-TAKEOVER", "earlier", new Date());
      await services.conversations.markInbound(existing.messageId!, "processed");
      await services.conversations.setHumanTakeover(existing.conversationId, true);

      const body = JSON.stringify(buildTextWebhook({ from: phone, text: "please help", messageId: "wamid.DURING-TAKEOVER" }));
      await request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200);
      await vi.waitFor(async () => {
        const messages = await services.conversations.messages(existing.conversationId);
        expect(messages.find((message) => message.waMessageId === "wamid.DURING-TAKEOVER")?.status).toBe("processed");
      });

      expect(agentCalls).toBe(0);
      expect(sent).toHaveLength(0);
    } finally {
      await close();
    }
  });

  it("re-checks takeover after the agent returns and suppresses its reply", async () => {
    const phone = "919876543212";
    let signalAgentStarted!: () => void;
    let releaseAgent!: () => void;
    const agentStarted = new Promise<void>((resolve) => { signalAgentStarted = resolve; });
    const agentPaused = new Promise<void>((resolve) => { releaseAgent = resolve; });
    const { app, sent, services, close } = await appWithPersistentConversations({
      agent: async () => {
        signalAgentStarted();
        await agentPaused;
        return "late bot reply";
      },
    });

    try {
      const body = JSON.stringify(buildTextWebhook({ from: phone, text: "need support", messageId: "wamid.TAKEOVER-RACE" }));
      await request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200);
      await agentStarted;

      const [conversation] = await services.conversations.list();
      expect(conversation).toBeDefined();
      await services.conversations.setHumanTakeover(conversation.id, true);
      releaseAgent();

      await vi.waitFor(async () => {
        const messages = await services.conversations.messages(conversation.id);
        expect(messages.find((message) => message.waMessageId === "wamid.TAKEOVER-RACE")?.status).toBe("processed");
      });
      expect(sent).toHaveLength(0);
    } finally {
      releaseAgent();
      await close();
    }
  });

  it("sends one fallback within 60 seconds when a tool finishes after the deadline", async () => {
    const phone = "919876543210";
    let refundCalls = 0;
    const { app, sent, services, db, close } = await appWithPersistentConversations({
      agentFactory: (currentServices) => {
        const requestRefund = currentServices.resolution.requestRefund.bind(currentServices.resolution);
        vi.spyOn(currentServices.resolution, "requestRefund").mockImplementation(async (...args) => {
          refundCalls += 1;
          await new Promise((resolve) => setTimeout(resolve, 2000));
          return requestRefund(...args);
        });
        return createSupportAgent({
          model: new ScriptedModel([
            toolCall("request_refund", { order_id: "ORD-1001", reason: "Product stopped working" }),
            new AIMessage("The refund is complete."),
          ]),
          services: currentServices,
          modelCallTimeoutMs: 1000,
          agentDeadlineMs: 1000,
        });
      },
    });

    try {
      await services.orders.ensureDemoData(phone);
      const body = JSON.stringify(buildTextWebhook({ from: phone, text: "refund my order", messageId: "wamid.LATE-TOOL" }));
      const startedAt = Date.now();
      await request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200);
      await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 5000 });
      expect(Date.now() - startedAt).toBeLessThan(60_000);
      expect(sent[0].body).toBe(FALLBACK_REPLY);
      expect(await services.tickets.listForPhone(phone)).toHaveLength(1);

      await request(app).post("/webhook").set("Content-Type", "application/json").send(body).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 2200));

      const { rows } = await db.query<{ fallback_ticket_id: string | null }>(
        "SELECT fallback_ticket_id FROM conversation_messages WHERE wa_message_id = $1",
        ["wamid.LATE-TOOL"],
      );
      expect(refundCalls).toBe(1);
      expect(rows[0].fallback_ticket_id).toBeTruthy();
      expect(await services.tickets.listForPhone(phone)).toHaveLength(2);
      expect(sent).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it("builds payloads that pass the signature check", () => {
    const body = JSON.stringify(buildTextWebhook({ from: "911", text: "hi" }));
    expect(verifySignature(Buffer.from(body), signPayload(body, SECRET), SECRET)).toBe(true);
  });
});
