import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { DomainError } from "../src/services/errors.js";
import { OrderRepo } from "../src/services/orders.js";
import { MAX_OPEN_PER_CUSTOMER, TicketRepo } from "../src/services/tickets.js";
import { createTestDb, resetDb } from "./helpers/testDb.js";

let db: Db;
let tickets: TicketRepo;
let orders: OrderRepo;

beforeAll(async () => {
  db = await createTestDb();
  tickets = new TicketRepo(db);
  orders = new OrderRepo(db);
});
beforeEach(() => resetDb(db));
afterAll(() => db.close());

const newOrder = async (phone = "911") =>
  (await orders.add({ phone, status: "delivered", placedAt: "2026-10-01", deliveredAt: "2026-10-10", items: [{ name: "Thing", qty: 1, priceInr: 100 }] })).id;
const base = { phone: "911", category: "refund", priority: "normal", subject: "Refund", description: "Earbuds stopped working" } as const;

describe("TicketRepo", () => {
  it("creates tickets with sequential ids", async () => {
    expect((await tickets.create(base)).id).toBe("TKT-0001");
    expect((await tickets.create({ ...base, category: "billing" })).id).toBe("TKT-0002");
  });

  it("blocks duplicate open tickets for the same order and category", async () => {
    const orderId = await newOrder();
    await tickets.create({ ...base, orderId });
    await expect(tickets.create({ ...base, orderId })).rejects.toThrow(DomainError);
  });

  it("caps open tickets per customer", async () => {
    for (let i = 0; i < MAX_OPEN_PER_CUSTOMER; i++) await tickets.create({ ...base, orderId: await newOrder() });
    await expect(tickets.create({ ...base, orderId: await newOrder() })).rejects.toThrow(DomainError);
  });

  it("only lets customers read or escalate their own tickets", async () => {
    const t = await tickets.create(base);
    await expect(tickets.get(t.id, "922")).rejects.toThrow(DomainError);
    await expect(tickets.escalate(t.id, "922", "angry customer")).rejects.toThrow(DomainError);
  });

  it("escalates once", async () => {
    const t = await tickets.create(base);
    expect((await tickets.escalate(t.id, "911", "customer asked for a person")).status).toBe("escalated");
    await expect(tickets.escalate(t.id, "911", "again please")).rejects.toThrow(DomainError);
  });

  it("keeps an audit timeline", async () => {
    const t = await tickets.create(base);
    await tickets.escalate(t.id, "911", "customer asked for a person");
    await tickets.resolveById(t.id, "Handled by phone", "admin");
    const done = await tickets.getById(t.id);
    expect(done.events.map((e) => e.actor)).toEqual(["agent", "agent", "admin"]);
    expect(done.status).toBe("resolved");
    expect(done.resolvedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("does not resolve twice", async () => {
    const t = await tickets.create(base);
    await tickets.resolveById(t.id, "Done", "admin");
    await expect(tickets.resolveById(t.id, "Again", "admin")).rejects.toThrow(DomainError);
  });
});
