import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { DomainError } from "../src/services/errors.js";
import { OrderRepo } from "../src/services/orders.js";
import { createTestDb, resetDb } from "./helpers/testDb.js";

const NOW = new Date("2026-10-16T05:00:00Z");
let db: Db;
let repo: OrderRepo;

beforeAll(async () => {
  db = await createTestDb();
  repo = new OrderRepo(db, "Asia/Kolkata");
});
beforeEach(async () => {
  await resetDb(db);
  await repo.ensureDemoData("911", NOW);
});
afterAll(() => db.close());

const byName = async (name: string) => (await repo.listForPhone("911")).find((o) => o.items[0].name === name)!;

describe("OrderRepo", () => {
  it("seeds demo orders once per customer", async () => {
    await repo.ensureDemoData("911", NOW);
    expect(await repo.listForPhone("911")).toHaveLength(5);
    expect(await repo.listForPhone("922")).toHaveLength(0);
  });

  it("hides other customers' orders behind the same error as a missing order", async () => {
    const id = (await repo.listForPhone("911"))[0].id;
    await expect(repo.get(id, "922")).rejects.toThrow(DomainError);
    await expect(repo.get("ORD-9999", "911")).rejects.toThrow(DomainError);
  });

  it("applies the 7-day refund window in code", async () => {
    expect((await repo.refundEligibility((await byName("Wireless Earbuds")).id, "911", NOW)).eligible).toBe(true);
    expect((await repo.refundEligibility((await byName("USB-C Hub")).id, "911", NOW)).eligible).toBe(false);
    expect((await repo.refundEligibility((await byName("Mechanical Keyboard")).id, "911", NOW)).eligible).toBe(false);
  });

  it("cancels only orders that have not shipped", async () => {
    const yoga = (await byName("Yoga Mat")).id;
    expect((await repo.cancel(yoga, "911", NOW)).status).toBe("cancelled");
    await expect(repo.cancel((await byName("USB-C Hub")).id, "911", NOW)).rejects.toThrow(DomainError);
    await expect(repo.cancel(yoga, "911", NOW)).rejects.toThrow(DomainError);
  });

  it("stores items and computes totals", async () => {
    const hub = await byName("USB-C Hub");
    expect(hub.items).toHaveLength(2);
    expect(hub.totalInr).toBe(1799 + 2 * 499);
    expect(hub.placedAt).toBe("2026-10-14");
  });
});
