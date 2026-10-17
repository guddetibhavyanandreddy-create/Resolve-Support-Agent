import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { DomainError } from "../src/services/errors.js";
import { createServices, type Services } from "../src/services/index.js";
import { createTestDb, resetDb } from "./helpers/testDb.js";

const NOW = new Date("2026-10-16T05:00:00Z");
let db: Db;
let s: Services;

beforeAll(async () => {
  db = await createTestDb();
  s = createServices(db, "Asia/Kolkata", 3000);
});
beforeEach(async () => {
  await resetDb(db);
  await s.orders.ensureDemoData("911", NOW);
});
afterAll(() => db.close());

const id = async (name: string) => (await s.orders.listForPhone("911")).find((o) => o.items[0].name === name)!.id;

describe("ResolutionService.requestRefund", () => {
  it("auto-approves a small in-policy refund and resolves the ticket", async () => {
    const r = await s.resolution.requestRefund("911", await id("Wireless Earbuds"), "Stopped working", NOW);
    expect(r.refund.status).toBe("approved");
    expect(r.refund.decidedBy).toBe("auto");
    expect(r.ticket.status).toBe("resolved");
  });

  it("sends a large refund to human review and escalates the ticket", async () => {
    const r = await s.resolution.requestRefund("911", await id("Smart Watch"), "Screen is cracked", NOW);
    expect(r.refund.status).toBe("pending_review");
    expect(r.ticket.status).toBe("escalated");
  });

  it("refuses refunds outside policy", async () => {
    await expect(s.resolution.requestRefund("911", await id("Mechanical Keyboard"), "Changed my mind", NOW)).rejects.toThrow(DomainError);
    await expect(s.resolution.requestRefund("911", await id("USB-C Hub"), "Not delivered yet", NOW)).rejects.toThrow(DomainError);
  });

  it("blocks a second refund for the same order", async () => {
    const orderId = await id("Wireless Earbuds");
    await s.resolution.requestRefund("911", orderId, "Stopped working", NOW);
    await expect(s.resolution.requestRefund("911", orderId, "Again please", NOW)).rejects.toThrow(DomainError);
  });

  it("never refunds another customer's order", async () => {
    await expect(s.resolution.requestRefund("922", await id("Wireless Earbuds"), "Not mine", NOW)).rejects.toThrow(DomainError);
  });

  it("leaves nothing behind when a refund is refused (transaction rollback)", async () => {
    await expect(s.resolution.requestRefund("911", await id("Mechanical Keyboard"), "Changed my mind", NOW)).rejects.toThrow();
    expect(await s.tickets.listForPhone("911")).toHaveLength(0);
    expect(await s.refunds.all()).toHaveLength(0);
  });
});

describe("ResolutionService.cancelOrder", () => {
  it("cancels an unshipped order and records a resolved ticket", async () => {
    const r = await s.resolution.cancelOrder("911", await id("Yoga Mat"), "Ordered by mistake", NOW);
    expect(r.order.status).toBe("cancelled");
    expect(r.ticket.status).toBe("resolved");
  });

  it("refuses shipped or delivered orders without leaving a ticket behind", async () => {
    await expect(s.resolution.cancelOrder("911", await id("USB-C Hub"), "Changed my mind", NOW)).rejects.toThrow(DomainError);
    await expect(s.resolution.cancelOrder("911", await id("Wireless Earbuds"), "Changed my mind", NOW)).rejects.toThrow(DomainError);
    expect(await s.tickets.listForPhone("911")).toHaveLength(0);
  });
});

describe("human review of refunds", () => {
  it("approve resolves the ticket once", async () => {
    const { refund } = await s.resolution.requestRefund("911", await id("Smart Watch"), "Screen is cracked", NOW);
    const done = await s.resolution.approveRefund(refund.id, "Verified photo", NOW);
    expect(done.refund.status).toBe("approved");
    expect(done.refund.decidedBy).toBe("admin");
    expect(done.ticket.status).toBe("resolved");
    await expect(s.resolution.approveRefund(refund.id)).rejects.toThrow(DomainError);
  });

  it("reject records the reason and lets the customer try again", async () => {
    const { refund } = await s.resolution.requestRefund("911", await id("Smart Watch"), "Screen is cracked", NOW);
    expect((await s.resolution.rejectRefund(refund.id, "Damage not covered", NOW)).refund.status).toBe("rejected");
    expect(await s.refunds.findActiveByOrder(refund.orderId)).toBeUndefined();
  });
});
