import type { Db } from "../db/client.js";
import { DomainError } from "./errors.js";
import type { Order, OrderRepo } from "./orders.js";
import type { Refund, RefundRepo } from "./refunds.js";
import type { Ticket, TicketRepo } from "./tickets.js";

export const DEFAULT_AUTO_REFUND_LIMIT_INR = 3000;
export const DEFAULT_ROLLING_CAP_INR = 5000;
export const ROLLING_WINDOW_DAYS = 30;

/**
 * Actions that actually resolve a complaint. All limits are enforced here, never in the prompt.
 * Every action runs in one database transaction: it fully happens or not at all.
 */
export class ResolutionService {
  constructor(
    private db: Db,
    private orders: OrderRepo,
    private tickets: TicketRepo,
    private refunds: RefundRepo,
    private autoRefundLimitInr = DEFAULT_AUTO_REFUND_LIMIT_INR,
    private rollingCapInr = DEFAULT_ROLLING_CAP_INR,
  ) {}

  requestRefund(phone: string, orderId: string, reason: string, now = new Date()): Promise<{ refund: Refund; ticket: Ticket; message: string }> {
    return this.db.transaction(async (tx) => {
      const order = await this.orders.get(orderId, phone, tx);
      const eligibility = await this.orders.refundEligibility(order.id, phone, now, tx);
      if (!eligibility.eligible) throw new DomainError(`Not eligible for a refund: ${eligibility.reason}`);

      const existing = await this.refunds.findActiveByOrder(order.id, tx);
      if (existing) throw new DomainError(`A refund for ${order.id} already exists (${existing.id}, status: ${existing.status}).`);

      const ticket =
        (await this.tickets.findOpen(phone, order.id, "refund", tx)) ??
        (await this.tickets.create({ phone, category: "refund", priority: "normal", subject: `Refund for ${order.id}`, description: reason, orderId: order.id }, now, "agent", tx));

            const since = new Date(now.getTime() - ROLLING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      const recentAuto = await this.refunds.autoApprovedTotal(phone, since, tx);
      const withinOrderLimit = order.totalInr <= this.autoRefundLimitInr;
      const withinCap = recentAuto + order.totalInr <= this.rollingCapInr;
      const auto = withinOrderLimit && withinCap;
      const reviewReason = !withinOrderLimit
        ? `exceeds the auto-approval limit of Rs ${this.autoRefundLimitInr}`
        : `would take this customer's auto-approved refunds past Rs ${this.rollingCapInr} in ${ROLLING_WINDOW_DAYS} days`;
      const refund = await this.refunds.create(
        { phone, orderId: order.id, ticketId: ticket.id, amountInr: order.totalInr, reason, status: auto ? "approved" : "pending_review" },
        now,
        tx,
      );

      if (auto) {
        await this.tickets.resolveById(ticket.id, `Refund ${refund.id} of Rs ${refund.amountInr} auto-approved (within policy).`, "system", now, tx);
      } else {
        await this.tickets.addEvent(ticket.id, "system", `Refund ${refund.id} of Rs ${refund.amountInr} ${reviewReason}.`, now, tx);
        if ((await this.tickets.getById(ticket.id, tx)).status === "open") {
          await this.tickets.escalateById(ticket.id, "Refund needs human approval", "system", now, tx);
        }
      }

      return {
        refund,
        ticket: await this.tickets.getById(ticket.id, tx),
        message: auto
          ? `Refund of Rs ${refund.amountInr} approved. It reaches the original payment method in 5-7 business days.`
          : `Refund of Rs ${refund.amountInr} needs human approval. The support team reviews it within 24 hours.`,
      };
    });
  }

  cancelOrder(phone: string, orderId: string, reason: string, now = new Date()): Promise<{ order: Order; ticket: Ticket }> {
    return this.db.transaction(async (tx) => {
      const order = await this.orders.get(orderId, phone, tx);
      if (order.status !== "processing") await this.orders.cancel(order.id, phone, now, tx); // throws the right explanation
      const ticket = await this.tickets.create({ phone, category: "other", priority: "normal", subject: `Cancellation of ${order.id}`, description: reason, orderId: order.id }, now, "agent", tx);
      const cancelled = await this.orders.cancel(order.id, phone, now, tx);
      const resolved = await this.tickets.resolveById(ticket.id, `Order ${order.id} cancelled before shipping.`, "system", now, tx);
      return { order: cancelled, ticket: resolved };
    });
  }

  /** Human approves a refund that was waiting for review. */
  approveRefund(refundId: string, note = "Approved by support", now = new Date()): Promise<{ refund: Refund; ticket: Ticket }> {
    return this.db.transaction(async (tx) => {
      const refund = await this.refunds.decide(refundId, "approved", note, now, tx);
      const ticket = await this.tickets.resolveById(refund.ticketId, `Refund ${refund.id} of Rs ${refund.amountInr} approved by support.`, "admin", now, tx);
      return { refund, ticket };
    });
  }

  rejectRefund(refundId: string, reason: string, now = new Date()): Promise<{ refund: Refund; ticket: Ticket }> {
    return this.db.transaction(async (tx) => {
      const refund = await this.refunds.decide(refundId, "rejected", reason, now, tx);
      const ticket = await this.tickets.resolveById(refund.ticketId, `Refund ${refund.id} declined: ${reason}`, "admin", now, tx);
      return { refund, ticket };
    });
  }
}
