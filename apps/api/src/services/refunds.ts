import { isUniqueViolation, type Db, type Queryable } from "../db/client.js";
import { DomainError } from "./errors.js";
import { clean, iso } from "./rows.js";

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

const SELECT = `
  SELECT r.id, r.phone, r.order_id AS "orderId", r.ticket_id AS "ticketId", r.amount_inr AS "amountInr",
         r.reason, r.status, r.decided_by AS "decidedBy", r.decision_note AS "decisionNote",
         r.created_at AS "createdAt", r.decided_at AS "decidedAt"
  FROM refunds r`;

function toRefund(row: Record<string, unknown>): Refund {
  const r = clean<Refund>(row);
  r.createdAt = iso(r.createdAt)!;
  if (r.decidedAt) r.decidedAt = iso(r.decidedAt)!;
  return r;
}

export class RefundRepo {
  constructor(private db: Db) {}

  private async select(q: Queryable, where: string, params: unknown[]): Promise<Refund[]> {
    const { rows } = await q.query(`${SELECT} ${where} ORDER BY length(r.id), r.id`, params);
    return rows.map(toRefund);
  }

  async create(
    input: { phone: string; orderId: string; ticketId: string; amountInr: number; reason: string; status: "approved" | "pending_review" },
    now = new Date(),
    q: Queryable = this.db,
  ): Promise<Refund> {
    const auto = input.status === "approved";
    try {
      const { rows } = await q.query<{ id: string }>(
        `INSERT INTO refunds (phone, order_id, ticket_id, amount_inr, reason, status, decided_by, created_at, decided_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [input.phone, input.orderId, input.ticketId, input.amountInr, input.reason, input.status, auto ? "auto" : null, now.toISOString(), auto ? now.toISOString() : null],
      );
      return this.get(rows[0].id, q);
    } catch (err) {
      // The database's unique index is the last line of defence against two refunds racing.
      if (isUniqueViolation(err)) throw new DomainError(`A refund for ${input.orderId} already exists.`);
      throw err;
    }
  }

  /** A refund that is approved or waiting for review blocks a second request for the same order. */
  async findActiveByOrder(orderId: string, q: Queryable = this.db): Promise<Refund | undefined> {
    return (await this.select(q, "WHERE r.order_id = $1 AND r.status <> 'rejected'", [orderId]))[0];
  }

  listForPhone(phone: string, q: Queryable = this.db): Promise<Refund[]> {
    return this.select(q, "WHERE r.phone = $1", [phone]);
  }
    /** Rs auto-approved for this customer since a given time (rolling window). */
  async autoApprovedTotal(phone: string, since: Date, q: Queryable = this.db): Promise<number> {
    const { rows } = await q.query<{ total: string }>(
      "SELECT COALESCE(SUM(amount_inr), 0) AS total FROM refunds WHERE phone = $1 AND status = 'approved' AND decided_by = 'auto' AND created_at >= $2",
      [phone, since.toISOString()],
    );
    return Number(rows[0].total);
  }

  async get(id: string, q: Queryable = this.db): Promise<Refund> {
    const [r] = await this.select(q, "WHERE r.id = $1", [id.toUpperCase()]);
    if (!r) throw new DomainError(`No refund ${id} found.`, 404);
    return r;
  }

  all(status?: RefundStatus, q: Queryable = this.db): Promise<Refund[]> {
    return status ? this.select(q, "WHERE r.status = $1", [status]) : this.select(q, "", []);
  }

  /** Human decision on a refund that was waiting for review. */
  async decide(id: string, status: "approved" | "rejected", note: string, now = new Date(), q: Queryable = this.db): Promise<Refund> {
    const { rows } = await q.query(
      "UPDATE refunds SET status = $2, decided_by = 'admin', decision_note = $3, decided_at = $4 WHERE id = $1 AND status = 'pending_review' RETURNING id",
      [id.toUpperCase(), status, note, now.toISOString()],
    );
    if (!rows.length) {
      const r = await this.get(id, q); // throws 404 if missing
      throw new DomainError(`Refund ${r.id} is already ${r.status}.`);
    }
    return this.get(id, q);
  }
}
