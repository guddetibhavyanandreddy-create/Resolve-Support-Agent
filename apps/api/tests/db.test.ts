import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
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
beforeEach(() => resetDb(db));
afterAll(() => db.close());

describe("database layer", () => {
  it("migrations are idempotent", async () => {
    expect(await runMigrations(db)).toEqual([]);
    const { rows } = await db.query("SELECT name FROM schema_migrations");
    expect(rows.map((r: any) => r.name)).toContain("001_init.sql");
  });

  it("enables row level security on every public table (Supabase's public API sees nothing)", async () => {
    const { rows } = await db.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  it("rolls back a whole transaction when something fails", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.query("INSERT INTO demo_seeded (phone) VALUES ('rollback-me')");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const { rows } = await db.query("SELECT phone FROM demo_seeded WHERE phone = 'rollback-me'");
    expect(rows).toEqual([]);
  });

  it("the database itself refuses a second live refund for one order", async () => {
    await s.orders.ensureDemoData("911", NOW);
    const [order] = await s.orders.listForPhone("911");
    const ticket = await s.tickets.create({ phone: "911", category: "refund", priority: "normal", subject: "Refund", description: "Broken item", orderId: order.id });
    const input = { phone: "911", orderId: order.id, ticketId: ticket.id, amountInr: 100, reason: "Broken item", status: "pending_review" as const };
    await s.refunds.create(input, NOW); // bypasses the service's friendly check on purpose
    await expect(s.refunds.create(input, NOW)).rejects.toThrow(DomainError);
  });

  it("formats ids and dates predictably", async () => {
    await s.orders.ensureDemoData("911", NOW);
    const orders = await s.orders.listForPhone("911");
    expect(orders[0].id).toBe("ORD-1001");
    expect(orders[0].placedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
