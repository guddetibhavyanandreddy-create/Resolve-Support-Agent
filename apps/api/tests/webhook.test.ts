import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTextWebhook } from "../src/whatsapp/payload.js";
import { signPayload, verifySignature } from "../src/whatsapp/signature.js";

const SECRET = "test-app-secret";

/** config.ts reads the environment once at import, so each test sets env first and imports fresh. */
async function appWith(opts: { secret?: string; agent?: (text: string) => Promise<string>; sendFails?: boolean }) {
  vi.resetModules();
  if (opts.secret) vi.stubEnv("WA_APP_SECRET", opts.secret);
  vi.stubEnv("WA_VERIFY_TOKEN", "verify-me");
  const { createApp } = await import("../src/app.js");
  const { ChatStore } = await import("../src/store/chatStore.js");
  const sent: { to: string; body: string }[] = [];
  const app = createApp({
    agent: { reply: async (_user: string, text: string) => (opts.agent ? opts.agent(text) : `echo: ${text}`) },
    store: new ChatStore(),
    services: {} as never,
    sender: {
      sendText: async (to: string, body: string) => {
        if (opts.sendFails) throw new Error("recipient not in allowed list");
        sent.push({ to, body });
      },
    },
  });
  return { app, sent };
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

  it("builds payloads that pass the signature check", () => {
    const body = JSON.stringify(buildTextWebhook({ from: "911", text: "hi" }));
    expect(verifySignature(Buffer.from(body), signPayload(body, SECRET), SECRET)).toBe(true);
  });
});
