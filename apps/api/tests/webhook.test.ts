import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
}) {
  vi.resetModules();
  vi.stubEnv("WA_APP_SECRET", opts.secret ?? "");
  vi.stubEnv("WA_VERIFY_TOKEN", "verify-me");
  const { createApp } = await import("../src/app.js");
  const { ChatStore } = await import("../src/store/chatStore.js");
  const sent: { to: string; body: string }[] = [];
  const app = createApp({
    agent: { reply: async (_user: string, text: string) => (opts.agent ? opts.agent(text) : `echo: ${text}`) },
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

async function appWithPersistentConversations(opts: Parameters<typeof appWith>[0]) {
  const db = await createTestDb();
  const services = createServices(db, "Asia/Kolkata", 3000);
  const setup = await appWith({ ...opts, services });
  return { ...setup, services, close: () => db.close() };
}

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

  it("builds payloads that pass the signature check", () => {
    const body = JSON.stringify(buildTextWebhook({ from: "911", text: "hi" }));
    expect(verifySignature(Buffer.from(body), signPayload(body, SECRET), SECRET)).toBe(true);
  });
});
