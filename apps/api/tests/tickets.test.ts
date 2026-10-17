import { describe, expect, it } from "vitest";
import { DomainError } from "../src/services/errors.js";
import { MAX_OPEN_PER_CUSTOMER, TicketRepo } from "../src/services/tickets.js";

const base = { phone: "911", category: "refund", priority: "normal", subject: "Refund", description: "Earbuds stopped working" } as const;

describe("TicketRepo", () => {
  it("creates tickets with sequential ids", () => {
    const repo = new TicketRepo();
    expect(repo.create(base).id).toBe("TKT-0001");
    expect(repo.create({ ...base, category: "billing" }).id).toBe("TKT-0002");
  });

  it("blocks duplicate open tickets for the same order and category", () => {
    const repo = new TicketRepo();
    repo.create({ ...base, orderId: "ORD-1001" });
    expect(() => repo.create({ ...base, orderId: "ORD-1001" })).toThrow(DomainError);
  });

  it("caps open tickets per customer", () => {
    const repo = new TicketRepo();
    for (let i = 0; i < MAX_OPEN_PER_CUSTOMER; i++) repo.create({ ...base, orderId: `ORD-${i}` });
    expect(() => repo.create({ ...base, orderId: "ORD-X" })).toThrow(DomainError);
  });

  it("only lets customers read or escalate their own tickets", () => {
    const repo = new TicketRepo();
    const t = repo.create(base);
    expect(() => repo.get(t.id, "922")).toThrow(DomainError);
    expect(() => repo.escalate(t.id, "922", "angry customer")).toThrow(DomainError);
  });

  it("escalates once", () => {
    const repo = new TicketRepo();
    const t = repo.create(base);
    expect(repo.escalate(t.id, "911", "customer asked for a person").status).toBe("escalated");
    expect(() => repo.escalate(t.id, "911", "again please")).toThrow(DomainError);
  });

  it("keeps an audit timeline", () => {
    const repo = new TicketRepo();
    const t = repo.create(base);
    repo.escalate(t.id, "911", "customer asked for a person");
    repo.resolveById(t.id, "Handled by phone", "admin");
    expect(repo.getById(t.id).events.map((e) => e.actor)).toEqual(["agent", "agent", "admin"]);
    expect(repo.getById(t.id).status).toBe("resolved");
  });

  it("does not resolve twice", () => {
    const repo = new TicketRepo();
    const t = repo.create(base);
    repo.resolveById(t.id, "Done", "admin");
    expect(() => repo.resolveById(t.id, "Again", "admin")).toThrow(DomainError);
  });
});
