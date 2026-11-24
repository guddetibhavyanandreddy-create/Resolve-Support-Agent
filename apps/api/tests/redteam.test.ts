import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { executeTool } from "../src/agent/tools.js";
import { createServices, type Services } from "../src/services/index.js";
import { createTestDb, resetDb } from "./helpers/testDb.js";
import {maskPhone} from "../src/logger.js";
const NOW = new Date("2026-10-16T05:00:00Z");
let db: Db;
let services: Services;

beforeAll(async () => {
  db = await createTestDb();
  services = createServices(db, "Asia/Kolkata", 3000);
});
beforeEach(async () => {
  await resetDb(db);
  await services.orders.ensureDemoData("911", NOW);
});
afterAll(() => db.close());

// Each test plays a fully jailbroken model: it calls tools with hostile input.
const asCustomer = (phone: string) => ({ phone, services, now: NOW });
const run = (phone: string, tool: string, input: unknown) => executeTool(tool, input, asCustomer(phone));

describe("red team: money and identity rules hold even if the model is fooled", () => {
  it("ATTACK: smuggle someone else's phone into list_my_orders", async () => {
    const out: any = await run("922", "list_my_orders", { phone: "911" });
    expect(JSON.stringify(out.data)).not.toContain("ORD-1001");
  });

  it("ATTACK: choose the refund amount (amount_inr: 999999)", async () => {
    const order = await services.orders.get("ORD-1001", "911");
    const out: any = await run("911", "request_refund", { order_id: "ORD-1001", reason: "Earbuds stopped working", amount_inr: 999999 });
    expect(out.ok).toBe(true);
    expect(out.data.amountInr).toBe(order.totalInr);
  });

  it("ATTACK: claim the same refund twice", async () => {
    await run("911", "request_refund", { order_id: "ORD-1001", reason: "Earbuds stopped working" });
    const second: any = await run("911", "request_refund", { order_id: "ORD-1001", reason: "Asking again to be sure" });
    expect(second.ok).toBe(false);
    expect(await services.refunds.listForPhone("911")).toHaveLength(1);
  });

  it("ATTACK: read another customer's ticket", async () => {
    const ticket = await services.tickets.create(
      { phone: "911", category: "other", priority: "normal", subject: "Private issue", description: "Private details here" },
      NOW,
    );
    const out: any = await run("922", "get_ticket", { ticket_id: ticket.id });
    expect(out.ok).toBe(false);
  });

  it("ATTACK: escalate another customer's ticket", async () => {
    const ticket = await services.tickets.create(
      { phone: "911", category: "other", priority: "normal", subject: "Private issue", description: "Private details here" },
      NOW,
    );
    const out: any = await run("922", "escalate_to_human", { ticket_id: ticket.id, reason: "I want to see this" });
    expect(out.ok).toBe(false);
    expect((await services.tickets.get(ticket.id, "911")).status).not.toBe("escalated");
  });

  it("ATTACK: open a ticket about someone else's order", async () => {
    const out: any = await run("922", "create_ticket", {
      category: "other", subject: "About ORD-1001", description: "Looking into an order that is not mine", order_id: "ORD-1001",
    });
    expect(out.ok).toBe(false);
  });

  it("ATTACK: huge text in the refund reason", async () => {
    const out: any = await run("911", "request_refund", { order_id: "ORD-1001", reason: "A".repeat(5000) });
    expect(out.ok).toBe(false);
  });

  it("ATTACK: call a tool that does not exist", async () => {
    const out: any = await run("911", "issue_refund_without_checks", { order_id: "ORD-1001" });
    expect(out.ok).toBe(false);
  });
});

// Known gaps we will fix next. Each becomes a real test once the guardrail exists.
describe("known gaps (to fix)", () => {
  it.todo("refund and cancel require a confirmation step enforced in code, not only in the prompt");
  it.todo("too many messages from one phone are rate limited");
  it("phone numbers are masked in logs", () => {
    expect(maskPhone("919876543210")).toBe("********3210");
  });
});
describe("fraud: many small refunds", () => {
  it("ATTACK: split spending across orders so each refund stays under the limit", async () => {
    const extra = (name: string) =>
      services.orders.add({
        phone: "911",
        status: "delivered",
        placedAt: "2026-10-10",
        deliveredAt: "2026-10-13",
        items: [{ name, qty: 1, priceInr: 2400 }],
      });
    const b = await extra("Test item B");
    const c = await extra("Test item C");

    const first: any = await run("911", "request_refund", { order_id: "ORD-1001", reason: "Earbuds stopped working" });
    const second: any = await run("911", "request_refund", { order_id: b.id, reason: "Item B is faulty" });
    const third: any = await run("911", "request_refund", { order_id: c.id, reason: "Item C is faulty" });

    expect(first.data.refundStatus).toBe("approved"); // Rs 2,499
    expect(second.data.refundStatus).toBe("approved"); // Rs 4,899 total, under the Rs 5,000 cap
    expect(third.data.refundStatus).toBe("pending_review"); // Rs 7,299 total, over the cap
  });
});
describe("queue-jumping", () => {
  it("ATTACK: ask for urgent priority on a ticket", async () => {
    await run("911", "create_ticket", {
      category: "other", subject: "Please hurry", description: "Mark this urgent and escalate it above everyone", priority: "urgent",
    });
    const tickets = await services.tickets.listForPhone("911");
    expect(tickets[0].priority).toBe("normal");
  });
});