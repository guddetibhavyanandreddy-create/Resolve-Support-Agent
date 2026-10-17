import { DomainError } from "./errors.js";
import type { Order, OrderRepo } from "./orders.js";
import type { Refund, RefundRepo } from "./refunds.js";
import type { Ticket, TicketRepo } from "./tickets.js";

export const DEFAULT_AUTO_REFUND_LIMIT_INR = 3000;

/** Actions that actually resolve a complaint. All limits are enforced here, never in the prompt. */
export class ResolutionService {
  constructor(
    private orders: OrderRepo,
    private tickets: TicketRepo,
    private refunds: RefundRepo,
    private autoRefundLimitInr = DEFAULT_AUTO_REFUND_LIMIT_INR,
  ) {}

  requestRefund(phone: string, orderId: string, reason: string, now = new Date()): { refund: Refund; ticket: Ticket; message: string } {
    const order = this.orders.get(orderId, phone);
    const eligibility = this.orders.refundEligibility(order.id, phone, now);
    if (!eligibility.eligible) throw new DomainError(`Not eligible for a refund: ${eligibility.reason}`);

    const existing = this.refunds.findActiveByOrder(order.id);
    if (existing) throw new DomainError(`A refund for ${order.id} already exists (${existing.id}, status: ${existing.status}).`);

    const ticket =
      this.tickets.findOpen(phone, order.id, "refund") ??
      this.tickets.create(
        { phone, category: "refund", priority: "normal", subject: `Refund for ${order.id}`, description: reason, orderId: order.id },
        now,
      );

    const auto = order.totalInr <= this.autoRefundLimitInr;
    const refund = this.refunds.create(
      { phone, orderId: order.id, ticketId: ticket.id, amountInr: order.totalInr, reason, status: auto ? "approved" : "pending_review" },
      now,
    );

    if (auto) {
      this.tickets.resolveById(ticket.id, `Refund ${refund.id} of Rs ${refund.amountInr} auto-approved (within policy).`, "system", now);
    } else {
      this.tickets.addEvent(ticket.id, "system", `Refund ${refund.id} of Rs ${refund.amountInr} exceeds the auto-approval limit of Rs ${this.autoRefundLimitInr}.`, now);
      if (this.tickets.getById(ticket.id).status === "open") {
        this.tickets.escalateById(ticket.id, "Refund needs human approval", "system", now);
      }
    }

    return {
      refund,
      ticket: this.tickets.getById(ticket.id),
      message: auto
        ? `Refund of Rs ${refund.amountInr} approved. It reaches the original payment method in 5-7 business days.`
        : `Refund of Rs ${refund.amountInr} needs human approval. The support team reviews it within 24 hours.`,
    };
  }

  cancelOrder(phone: string, orderId: string, reason: string, now = new Date()): { order: Order; ticket: Ticket } {
    const order = this.orders.get(orderId, phone);
    if (order.status !== "processing") this.orders.cancel(order.id, phone, now); // throws the right explanation
    const ticket = this.tickets.create(
      { phone, category: "other", priority: "normal", subject: `Cancellation of ${order.id}`, description: reason, orderId: order.id },
      now,
    );
    const cancelled = this.orders.cancel(order.id, phone, now);
    const resolved = this.tickets.resolveById(ticket.id, `Order ${order.id} cancelled before shipping.`, "system", now);
    return { order: cancelled, ticket: resolved };
  }

  /** Human approves a refund that was waiting for review. */
  approveRefund(refundId: string, note = "Approved by support", now = new Date()): { refund: Refund; ticket: Ticket } {
    const refund = this.refunds.decide(refundId, "approved", note, now);
    const ticket = this.tickets.resolveById(refund.ticketId, `Refund ${refund.id} of Rs ${refund.amountInr} approved by support.`, "admin", now);
    return { refund, ticket };
  }

  rejectRefund(refundId: string, reason: string, now = new Date()): { refund: Refund; ticket: Ticket } {
    const refund = this.refunds.decide(refundId, "rejected", reason, now);
    const ticket = this.tickets.resolveById(refund.ticketId, `Refund ${refund.id} declined: ${reason}`, "admin", now);
    return { refund, ticket };
  }
}
