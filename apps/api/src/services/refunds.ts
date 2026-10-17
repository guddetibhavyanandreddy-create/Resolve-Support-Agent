import { DomainError } from "./errors.js";

export type RefundStatus = "approved" | "pending_review" | "rejected";

export interface Refund {
  id: string;
  phone: string;
  orderId: string;
  ticketId: string;
  amountInr: number;
  reason: string;
  status: RefundStatus;
  decidedBy?: "auto" | "admin";
  decisionNote?: string;
  createdAt: string;
  decidedAt?: string;
}

export class RefundRepo {
  private refunds: Refund[] = [];
  private seq = 1;

  create(
    input: { phone: string; orderId: string; ticketId: string; amountInr: number; reason: string; status: "approved" | "pending_review" },
    now = new Date(),
  ): Refund {
    const auto = input.status === "approved";
    const refund: Refund = {
      ...input,
      id: `RFD-${String(this.seq++).padStart(4, "0")}`,
      createdAt: now.toISOString(),
      ...(auto ? { decidedBy: "auto" as const, decidedAt: now.toISOString() } : {}),
    };
    this.refunds.push(refund);
    return refund;
  }

  /** A refund that is approved or waiting for review blocks a second request for the same order. */
  findActiveByOrder(orderId: string): Refund | undefined {
    return this.refunds.find((r) => r.orderId === orderId && r.status !== "rejected");
  }

  listForPhone(phone: string): Refund[] {
    return this.refunds.filter((r) => r.phone === phone);
  }

  get(id: string): Refund {
    const r = this.refunds.find((x) => x.id === id.toUpperCase());
    if (!r) throw new DomainError(`No refund ${id} found.`, 404);
    return r;
  }

  all(status?: RefundStatus): Refund[] {
    return status ? this.refunds.filter((r) => r.status === status) : [...this.refunds];
  }

  /** Human decision on a refund that was waiting for review. */
  decide(id: string, status: "approved" | "rejected", note: string, now = new Date()): Refund {
    const r = this.get(id);
    if (r.status !== "pending_review") throw new DomainError(`Refund ${r.id} is already ${r.status}.`);
    r.status = status;
    r.decidedBy = "admin";
    r.decisionNote = note;
    r.decidedAt = now.toISOString();
    return r;
  }
}
