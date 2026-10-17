import { describe, expect, it } from "vitest";
import { DomainError } from "../src/services/errors.js";
import { OrderRepo } from "../src/services/orders.js";

const NOW = new Date("2026-10-16T05:00:00Z");

function seeded() {
  const repo = new OrderRepo("Asia/Kolkata");
  repo.ensureDemoData("911", NOW);
  return repo;
}
const byName = (repo: OrderRepo, name: string) => repo.listForPhone("911").find((o) => o.items[0].name === name)!;

describe("OrderRepo", () => {
  it("seeds demo orders once per customer", () => {
    const repo = seeded();
    repo.ensureDemoData("911", NOW);
    expect(repo.listForPhone("911")).toHaveLength(5);
    expect(repo.listForPhone("922")).toHaveLength(0);
  });

  it("hides other customers' orders behind the same error as a missing order", () => {
    const repo = seeded();
    const id = repo.listForPhone("911")[0].id;
    expect(() => repo.get(id, "922")).toThrow(DomainError);
    expect(() => repo.get("ORD-9999", "911")).toThrow(DomainError);
  });

  it("applies the 7-day refund window in code", () => {
    const repo = seeded();
    expect(repo.refundEligibility(byName(repo, "Wireless Earbuds").id, "911", NOW).eligible).toBe(true);
    expect(repo.refundEligibility(byName(repo, "USB-C Hub").id, "911", NOW).eligible).toBe(false);
    expect(repo.refundEligibility(byName(repo, "Mechanical Keyboard").id, "911", NOW).eligible).toBe(false);
  });

  it("cancels only orders that have not shipped", () => {
    const repo = seeded();
    expect(repo.cancel(byName(repo, "Yoga Mat").id, "911", NOW).status).toBe("cancelled");
    expect(() => repo.cancel(byName(repo, "USB-C Hub").id, "911", NOW)).toThrow(DomainError);
    expect(() => repo.cancel(byName(repo, "Yoga Mat").id, "911", NOW)).toThrow(DomainError);
  });

  it("computes order totals", () => {
    const repo = seeded();
    expect(byName(repo, "USB-C Hub").totalInr).toBe(1799 + 2 * 499);
  });
});
