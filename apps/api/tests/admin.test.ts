import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAdminRouter } from "../src/admin/routes.js";
import type { Db } from "../src/db/client.js";
import { createServices, type Services } from "../src/services/index.js";
import { createTestDb, resetDb } from "./helpers/testDb.js";

const NOW = new Date("2026-10-16T05:00:00Z");
const KEY = "test-admin-key-1234567";
const auth = { Authorization: `Bearer ${KEY}` };

let db: Db;
let services: Services;
let sent: { to: string; body: string }[];

beforeAll(async () => {
  db = await createTestDb();
  services = createServices(db, "Asia/Kolkata", 3000);
});
beforeEach(async () => {
  await resetDb(db);
  await services.orders.ensureDemoData("911", NOW);
  sent = [];
});
afterAll(() => db.close());

function appWith(apiKey: string | undefined = KEY, sendFails = false) {
  const sender = {
    sendText: async (to: string, body: string) => {
      if (sendFails) throw new Error("temporary WhatsApp failure");
      sent.push({ to, body });
      return { waMessageId: "wamid.ADMIN-HUMAN" };
    },
  };
  const app = express();
  app.use(express.json());
  app.use("/admin", createAdminRouter({ services, sender, apiKey }));
  return app;
}
const orderId = async (name: string) => (await services.orders.listForPhone("911")).find((o) => o.items[0].name === name)!.id;

describe("admin API", () => {
  it("is disabled until a key is configured", async () => {
    const app = express();
    app.use("/admin", createAdminRouter({ services, sender: { sendText: async () => {} } }));
    await request(app).get("/admin/tickets").set(auth).expect(503);
  });

  it("rejects missing or wrong keys", async () => {
    const app = appWith();
    await request(app).get("/admin/tickets").expect(401);
    await request(app).get("/admin/tickets").set("Authorization", "Bearer wrong").expect(401);
  });

  it("limits failed admin keys per IP without counting authenticated requests", async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    let app: ReturnType<typeof express>;
    try {
      const { createApp } = await import("../src/app.js");
      const { ChatStore } = await import("../src/store/chatStore.js");
      app = createApp({
        agent: { reply: async () => "" },
        store: new ChatStore(),
        services,
        sender: { sendText: async () => {} },
        adminApiKey: KEY,
      });
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }

    expect(app!.get("trust proxy")).toBe(1);
    for (let i = 0; i < 12; i++) {
      await request(app!).get("/admin/not-a-route").set("X-Forwarded-For", "203.0.113.10").set(auth).expect(404);
    }
    for (let i = 0; i < 10; i++) {
      await request(app!).get("/admin/not-a-route").set("X-Forwarded-For", "203.0.113.10").set("Authorization", "Bearer wrong").expect(401);
    }
    await request(app!).get("/admin/not-a-route").set("X-Forwarded-For", "203.0.113.11").set("Authorization", "Bearer wrong").expect(401);
    await request(app!)
      .get("/admin/not-a-route")
      .set("X-Forwarded-For", "203.0.113.10")
      .set("Authorization", "Bearer wrong")
      .expect(429)
      .then((res) => expect(res.body.error).toMatch(/too many failed admin key attempts/i));
  });

  it("lists and retrieves conversations only with a valid key", async () => {
    const claim = await services.conversations.claimInbound("919001234567", "wamid.ADMIN", "hello", NOW);
    await services.conversations.markInbound(claim.messageId!, "processed", NOW);
    await services.conversations.saveOutbound(claim.conversationId, "bot", "Hi", "wamid.OUT", "sent", NOW);
    const app = appWith();

    await request(app).get("/admin/conversations").expect(401);
    await request(app).get("/admin/conversations").set(auth).expect(200).then((res) => {
      expect(res.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: claim.conversationId, phone: "919001234567" })]));
    });
    await request(app).get(`/admin/conversations/${claim.conversationId}/messages`).set(auth).expect(200).then((res) => {
      expect(res.body).toHaveLength(2);
      expect(res.body[0]).toEqual(expect.objectContaining({ sender: "customer", text: "hello", status: "processed" }));
      expect(res.body[1]).toEqual(expect.objectContaining({ sender: "bot", text: "Hi", status: "sent", waMessageId: "wamid.OUT" }));
    });
    await request(app).get("/admin/conversations/CONV-9999/messages").set(auth).expect(404);
  });

  it("toggles human takeover and sends a persisted human reply only while active", async () => {
    const inbound = await services.conversations.claimInbound("919001234568", "wamid.TAKEOVER-API", "I need a person", NOW);
    await services.conversations.markInbound(inbound.messageId!, "processed", NOW);
    const app = appWith();

    await request(app).patch(`/admin/conversations/${inbound.conversationId}/takeover`).send({ active: true }).expect(401);
    await request(app).post(`/admin/conversations/${inbound.conversationId}/messages`).send({ text: "Hello" }).expect(401);
    await request(app).patch(`/admin/conversations/${inbound.conversationId}/takeover`).set(auth).send({ active: "yes" }).expect(400);

    await request(app)
      .patch(`/admin/conversations/${inbound.conversationId}/takeover`)
      .set(auth)
      .send({ active: true })
      .expect(200, { active: true });

    await request(app)
      .post(`/admin/conversations/${inbound.conversationId}/messages`)
      .set(auth)
      .send({ text: "Hello, I can help." })
      .expect(201)
      .then((res) => expect(res.body.notified).toBe(true));

    expect(sent).toEqual([{ to: "919001234568", body: "Hello, I can help." }]);
    expect(await services.conversations.messages(inbound.conversationId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ sender: "human", text: "Hello, I can help.", status: "sent", waMessageId: "wamid.ADMIN-HUMAN" }),
    ]));

    await request(app)
      .patch(`/admin/conversations/${inbound.conversationId}/takeover`)
      .set(auth)
      .send({ active: false })
      .expect(200, { active: false });
    await request(app)
      .post(`/admin/conversations/${inbound.conversationId}/messages`)
      .set(auth)
      .send({ text: "I should not be sent" })
      .expect(409);
    expect(sent).toHaveLength(1);
  });

  it("records a failed human reply when WhatsApp rejects the send", async () => {
    const inbound = await services.conversations.claimInbound("919001234569", "wamid.TAKEOVER-FAIL", "I need a person", NOW);
    await services.conversations.setHumanTakeover(inbound.conversationId, true, NOW);
    const app = appWith(KEY, true);

    await request(app)
      .post(`/admin/conversations/${inbound.conversationId}/messages`)
      .set(auth)
      .send({ text: "Hello" })
      .expect(502);

    expect((await services.conversations.messages(inbound.conversationId)).at(-1)).toEqual(
      expect.objectContaining({ sender: "human", text: "Hello", status: "failed" }),
    );
    expect(sent).toHaveLength(0);
  });

  it("lists tickets and filters by status", async () => {
    await services.resolution.requestRefund("911", await orderId("Smart Watch"), "Screen is cracked", NOW);
    const app = appWith();
    expect((await request(app).get("/admin/tickets").set(auth).expect(200)).body).toHaveLength(1);
    expect((await request(app).get("/admin/tickets?status=escalated").set(auth).expect(200)).body).toHaveLength(1);
    await request(app).get("/admin/tickets?status=bogus").set(auth).expect(400);
  });

  it("resolves a ticket and notifies the customer on WhatsApp", async () => {
    const t = await services.tickets.create({ phone: "911", category: "delivery", priority: "normal", subject: "Late parcel", description: "Not arrived yet" });
    const app = appWith();
    const res = await request(app).post(`/admin/tickets/${t.id}/resolve`).set(auth).send({ resolution: "Parcel re-dispatched" }).expect(200);
    expect(res.body.ticket.status).toBe("resolved");
    expect(res.body.notified).toBe(true);
    expect(sent[0].to).toBe("911");
    expect(sent[0].body).toContain("re-dispatched");
    await request(app).post(`/admin/tickets/${t.id}/resolve`).set(auth).send({ resolution: "Again" }).expect(409);
    await request(app).post("/admin/tickets/TKT-9999/resolve").set(auth).send({ resolution: "Nope nope" }).expect(404);
  });

  it("approves a pending refund once and notifies the customer", async () => {
    const { refund } = await services.resolution.requestRefund("911", await orderId("Smart Watch"), "Screen is cracked", NOW);
    const app = appWith();
    const res = await request(app).post(`/admin/refunds/${refund.id}/approve`).set(auth).send({}).expect(200);
    expect(res.body.refund.status).toBe("approved");
    expect(res.body.ticket.status).toBe("resolved");
    expect(sent[0].body).toContain("approved");
    await request(app).post(`/admin/refunds/${refund.id}/approve`).set(auth).send({}).expect(409);
  });

  it("rejects a refund with a reason", async () => {
    const { refund } = await services.resolution.requestRefund("911", await orderId("Smart Watch"), "Screen is cracked", NOW);
    const app = appWith();
    await request(app).post(`/admin/refunds/${refund.id}/reject`).set(auth).send({}).expect(400);
    await request(app).post(`/admin/refunds/${refund.id}/reject`).set(auth).send({ reason: "Damage is not covered" }).expect(200);
    expect(sent[0].body).toContain("couldn't approve");
  });

  it("reports stats", async () => {
    await services.resolution.requestRefund("911", await orderId("Wireless Earbuds"), "Stopped working", NOW);
    await services.resolution.requestRefund("911", await orderId("Smart Watch"), "Screen is cracked", NOW);
    const { body } = await request(appWith()).get("/admin/stats").set(auth).expect(200);
    expect(body.tickets.total).toBe(2);
    expect(body.refunds.autoApproved).toBe(1);
    expect(body.refunds.refundedInr).toBe(2499);
    expect(body.autoResolutionRate).toBe(0.5);
  });
});

describe("CORS for the dashboard", () => {
  it("allows only the configured dashboard origin", async () => {
    const { createApp } = await import("../src/app.js");
    const app = createApp({
      agent: { reply: async () => "" },
      store: new (await import("../src/store/chatStore.js")).ChatStore(),
      services,
      sender: { sendText: async () => {} },
      adminApiKey: KEY,
      dashboardOrigin: "https://console.example.com",
    });
    const allowed = await request(app).options("/admin/stats").set("Origin", "https://console.example.com").set("Access-Control-Request-Method", "GET");
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://console.example.com");
    const blocked = await request(app).options("/admin/stats").set("Origin", "https://evil.example").set("Access-Control-Request-Method", "GET");
    expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
