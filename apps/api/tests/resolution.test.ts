import { describe, expect, it } from "vitest";
import { DomainError } from "../src/services/errors.js";
import { createServices } from "../src/services/index.js";

const NOW = new Date("2026-10-16T05:00:00Z");

function setup() {
  const s = createServices("Asia/Kolkata", 3000);
  s.orders.ensureDemoData("911", NOW);
  const id = (name: string) => s.orders.listForPhone("911").find((o) => o.items[0].name === name)!.id;
  return { s, id };
}

describe("ResolutionService.requestRefund", () => {
  it("auto-approves a small in-policy refund and resolves the ticket", () => {
    const { s, id } = setup();
    const r = s.resolution.requestRefund("911", id("Wireless Earbuds"), "Stopped working", NOW);
    expect(r.refund.status).toBe("approved");
    expect(r.refund.decidedBy).toBe("auto");
    expect(r.ticket.status).toBe("resolved");
  });

  it("sends a large refund to human review and escalates the ticket", () => {
    const { s, id } = setup();
    const r = s.resolution.requestRefund("911", id("Smart Watch"), "Screen is cracked", NOW);
    expect(r.refund.status).toBe("pending_review");
    expect(r.ticket.status).toBe("escalated");
  });

  it("refuses refunds outside policy", () => {
    const { s, id } = setup();
    expect(() => s.resolution.requestRefund("911", id("Mechanical Keyboard"), "Changed my mind", NOW)).toThrow(DomainError);
    expect(() => s.resolution.requestRefund("911", id("USB-C Hub"), "Not delivered yet", NOW)).toThrow(DomainError);
  });

  it("blocks a second refund for the same order", () => {
    const { s, id } = setup();
    s.resolution.requestRefund("911", id("Wireless Earbuds"), "Stopped working", NOW);
    expect(() => s.resolution.requestRefund("911", id("Wireless Earbuds"), "Again please", NOW)).toThrow(DomainError);
  });

  it("never refunds another customer's order", () => {
    const { s, id } = setup();
    expect(() => s.resolution.requestRefund("922", id("Wireless Earbuds"), "Not mine", NOW)).toThrow(DomainError);
  });
});

describe("ResolutionService.cancelOrder", () => {
  it("cancels an unshipped order and records a resolved ticket", () => {
    const { s, id } = setup();
    const r = s.resolution.cancelOrder("911", id("Yoga Mat"), "Ordered by mistake", NOW);
    expect(r.order.status).toBe("cancelled");
    expect(r.ticket.status).toBe("resolved");
  });

  it("refuses shipped or delivered orders without leaving a ticket behind", () => {
    const { s, id } = setup();
    expect(() => s.resolution.cancelOrder("911", id("USB-C Hub"), "Changed my mind", NOW)).toThrow(DomainError);
    expect(() => s.resolution.cancelOrder("911", id("Wireless Earbuds"), "Changed my mind", NOW)).toThrow(DomainError);
    expect(s.tickets.listForPhone("911")).toHaveLength(0);
  });
});

describe("human review of refunds", () => {
  it("approve resolves the ticket once", () => {
    const { s, id } = setup();
    const { refund } = s.resolution.requestRefund("911", id("Smart Watch"), "Screen is cracked", NOW);
    const done = s.resolution.approveRefund(refund.id, "Verified photo", NOW);
    expect(done.refund.status).toBe("approved");
    expect(done.refund.decidedBy).toBe("admin");
    expect(done.ticket.status).toBe("resolved");
    expect(() => s.resolution.approveRefund(refund.id)).toThrow(DomainError);
  });

  it("reject records the reason and lets the customer try again", () => {
    const { s, id } = setup();
    const { refund } = s.resolution.requestRefund("911", id("Smart Watch"), "Screen is cracked", NOW);
    expect(s.resolution.rejectRefund(refund.id, "Damage not covered", NOW).refund.status).toBe("rejected");
    expect(s.refunds.findActiveByOrder(refund.orderId)).toBeUndefined();
  });
});
