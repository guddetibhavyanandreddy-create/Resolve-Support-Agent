import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createAdminRouter } from "../src/admin/routes.js";
import { createServices } from "../src/services/index.js";

const NOW = new Date("2026-10-16T05:00:00Z");
const KEY = "test-admin-key-1234567";

function build(apiKey: string | null = KEY) {
  const services = createServices("Asia/Kolkata", 3000);
  services.orders.ensureDemoData("911", NOW);
  const sent: { to: string; body: string }[] = [];
  const sender = { sendText: async (to: string, body: string) => void sent.push({ to, body }) };
  const app = express();
  app.use(express.json());
  app.use("/admin", createAdminRouter({ services, sender, apiKey: apiKey ?? undefined }));
  const orderId = (name: string) => services.orders.listForPhone("911").find((o) => o.items[0].name === name)!.id;
  return { app, services, sent, orderId };
}
const auth = { Authorization: `Bearer ${KEY}` };

describe("admin API", () => {
  it("is disabled until a key is configured", async () => {
    const { app } = build(null);
    await request(app).get("/admin/tickets").set(auth).expect(503);
  });

  it("rejects missing or wrong keys", async () => {
    const { app } = build();
    await request(app).get("/admin/tickets").expect(401);
    await request(app).get("/admin/tickets").set("Authorization", "Bearer wrong").expect(401);
  });

  it("lists tickets and filters by status", async () => {
    const { app, services, orderId } = build();
    services.resolution.requestRefund("911", orderId("Smart Watch"), "Screen is cracked", NOW);
    const all = await request(app).get("/admin/tickets").set(auth).expect(200);
    expect(all.body).toHaveLength(1);
    const escalated = await request(app).get("/admin/tickets?status=escalated").set(auth).expect(200);
    expect(escalated.body).toHaveLength(1);
    await request(app).get("/admin/tickets?status=bogus").set(auth).expect(400);
  });

  it("resolves a ticket and notifies the customer on WhatsApp", async () => {
    const { app, services, sent } = build();
    const t = services.tickets.create({ phone: "911", category: "delivery", priority: "normal", subject: "Late parcel", description: "Not arrived yet" });
    const res = await request(app).post(`/admin/tickets/${t.id}/resolve`).set(auth).send({ resolution: "Parcel re-dispatched" }).expect(200);
    expect(res.body.ticket.status).toBe("resolved");
    expect(res.body.notified).toBe(true);
    expect(sent[0].to).toBe("911");
    expect(sent[0].body).toContain("re-dispatched");
    await request(app).post(`/admin/tickets/${t.id}/resolve`).set(auth).send({ resolution: "Again" }).expect(409);
    await request(app).post("/admin/tickets/TKT-9999/resolve").set(auth).send({ resolution: "Nope nope" }).expect(404);
  });

  it("approves a pending refund once and notifies the customer", async () => {
    const { app, services, sent, orderId } = build();
    const { refund } = services.resolution.requestRefund("911", orderId("Smart Watch"), "Screen is cracked", NOW);
    const res = await request(app).post(`/admin/refunds/${refund.id}/approve`).set(auth).send({}).expect(200);
    expect(res.body.refund.status).toBe("approved");
    expect(res.body.ticket.status).toBe("resolved");
    expect(sent[0].body).toContain("approved");
    await request(app).post(`/admin/refunds/${refund.id}/approve`).set(auth).send({}).expect(409);
  });

  it("rejects a refund with a reason", async () => {
    const { app, services, sent, orderId } = build();
    const { refund } = services.resolution.requestRefund("911", orderId("Smart Watch"), "Screen is cracked", NOW);
    await request(app).post(`/admin/refunds/${refund.id}/reject`).set(auth).send({}).expect(400);
    await request(app).post(`/admin/refunds/${refund.id}/reject`).set(auth).send({ reason: "Damage is not covered" }).expect(200);
    expect(sent[0].body).toContain("couldn't approve");
  });

  it("reports stats", async () => {
    const { app, services, orderId } = build();
    services.resolution.requestRefund("911", orderId("Wireless Earbuds"), "Stopped working", NOW);
    services.resolution.requestRefund("911", orderId("Smart Watch"), "Screen is cracked", NOW);
    const { body } = await request(app).get("/admin/stats").set(auth).expect(200);
    expect(body.tickets.total).toBe(2);
    expect(body.refunds.autoApproved).toBe(1);
    expect(body.refunds.refundedInr).toBe(2499);
    expect(body.autoResolutionRate).toBe(0.5);
  });
});
