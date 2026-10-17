import { isUniqueViolation, withTx, type Db, type Queryable } from "../db/client.js";
import { DomainError } from "./errors.js";
import { clean, iso } from "./rows.js";

export const CATEGORIES = ["refund", "delivery", "product_issue", "billing", "other"] as const;
export const PRIORITIES = ["low", "normal", "high"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Actor = "customer" | "agent" | "admin" | "system";
export type TicketStatus = "open" | "escalated" | "resolved";

export interface TicketEvent {
  at: string;
  actor: Actor;
  note: string;
}

export interface Ticket {
  id: string;
  phone: string;
  category: Category;
  priority: Priority;
  subject: string;
  description: string;
  orderId?: string;
  status: TicketStatus;
  escalationReason?: string;
  resolution?: string;
  resolvedAt?: string;
  createdAt: string;
  events: TicketEvent[];
}

export const MAX_OPEN_PER_CUSTOMER = 5;

const SELECT = `
  SELECT t.id, t.phone, t.category, t.priority, t.subject, t.description,
         t.order_id AS "orderId", t.status, t.escalation_reason AS "escalationReason",
         t.resolution, t.resolved_at AS "resolvedAt", t.created_at AS "createdAt",
         COALESCE(json_agg(json_build_object('at', e.at, 'actor', e.actor, 'note', e.note) ORDER BY e.id)
                  FILTER (WHERE e.id IS NOT NULL), '[]'::json) AS events
  FROM tickets t LEFT JOIN ticket_events e ON e.ticket_id = t.id`;

function toTicket(row: Record<string, unknown>): Ticket {
  const t = clean<Ticket>(row);
  t.createdAt = iso(t.createdAt)!;
  if (t.resolvedAt) t.resolvedAt = iso(t.resolvedAt)!;
  t.events = (t.events as TicketEvent[]).map((e) => ({ ...e, at: iso(e.at)! }));
  return t;
}

export class TicketRepo {
  constructor(private db: Db) {}

  private async select(q: Queryable, where: string, params: unknown[]): Promise<Ticket[]> {
    const { rows } = await q.query(`${SELECT} ${where} GROUP BY t.id ORDER BY length(t.id), t.id`, params);
    return rows.map(toTicket);
  }

  async create(
    input: { phone: string; category: Category; priority: Priority; subject: string; description: string; orderId?: string },
    now = new Date(),
    actor: Actor = "agent",
    q?: Queryable,
  ): Promise<Ticket> {
    return withTx(this.db, q, async (tx) => {
      const duplicate = input.orderId ? await this.findOpen(input.phone, input.orderId, input.category, tx) : undefined;
      if (duplicate) throw new DomainError(`An open ${input.category} ticket (${duplicate.id}) already exists for ${input.orderId}.`);

      const { rows: counted } = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM tickets WHERE phone = $1 AND status <> 'resolved'", [input.phone]);
      if (counted[0].n >= MAX_OPEN_PER_CUSTOMER) {
        throw new DomainError(`The customer already has ${MAX_OPEN_PER_CUSTOMER} open tickets. Escalate to a human instead.`);
      }

      let id: string;
      try {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO tickets (phone, category, priority, subject, description, order_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [input.phone, input.category, input.priority, input.subject, input.description, input.orderId ?? null, now.toISOString()],
        );
        id = rows[0].id;
      } catch (err) {
        if (isUniqueViolation(err)) throw new DomainError(`An open ${input.category} ticket already exists for ${input.orderId}.`);
        throw err;
      }
      await tx.query("INSERT INTO ticket_events (ticket_id, at, actor, note) VALUES ($1, $2, $3, $4)", [id, now.toISOString(), actor, "Ticket created"]);
      return this.getById(id, tx);
    });
  }

  async findOpen(phone: string, orderId: string, category: Category, q: Queryable = this.db): Promise<Ticket | undefined> {
    return (await this.select(q, "WHERE t.phone = $1 AND t.order_id = $2 AND t.category = $3 AND t.status <> 'resolved'", [phone, orderId, category]))[0];
  }

  listForPhone(phone: string, q: Queryable = this.db): Promise<Ticket[]> {
    return this.select(q, "WHERE t.phone = $1", [phone]);
  }

  /** Customer-scoped lookup. */
  async get(id: string, phone: string, q: Queryable = this.db): Promise<Ticket> {
    const [t] = await this.select(q, "WHERE t.id = $1 AND t.phone = $2", [id.toUpperCase(), phone]);
    if (!t) throw new DomainError(`No ticket ${id} found for this customer.`, 404);
    return t;
  }

  /** Internal (admin/system) lookup. */
  async getById(id: string, q: Queryable = this.db): Promise<Ticket> {
    const [t] = await this.select(q, "WHERE t.id = $1", [id.toUpperCase()]);
    if (!t) throw new DomainError(`No ticket ${id} found.`, 404);
    return t;
  }

  all(status?: TicketStatus, q: Queryable = this.db): Promise<Ticket[]> {
    return status ? this.select(q, "WHERE t.status = $1", [status]) : this.select(q, "", []);
  }

  async addEvent(id: string, actor: Actor, note: string, now = new Date(), q: Queryable = this.db): Promise<void> {
    await this.getById(id, q);
    await q.query("INSERT INTO ticket_events (ticket_id, at, actor, note) VALUES ($1, $2, $3, $4)", [id.toUpperCase(), now.toISOString(), actor, note]);
  }

  /** Human handoff requested from the customer's chat. */
  async escalate(id: string, phone: string, reason: string, now = new Date(), q?: Queryable): Promise<Ticket> {
    return withTx(this.db, q, async (tx) => {
      await this.get(id, phone, tx);
      return this.escalateById(id, reason, "agent", now, tx);
    });
  }

  async escalateById(id: string, reason: string, actor: Actor, now = new Date(), q?: Queryable): Promise<Ticket> {
    return withTx(this.db, q, async (tx) => {
      const { rows } = await tx.query("UPDATE tickets SET status = 'escalated', escalation_reason = $2 WHERE id = $1 AND status = 'open' RETURNING id", [id.toUpperCase(), reason]);
      if (!rows.length) {
        const t = await this.getById(id, tx); // throws 404 if it does not exist
        throw new DomainError(t.status === "resolved" ? `Ticket ${t.id} is already resolved.` : `Ticket ${t.id} is already escalated to a human.`);
      }
      await tx.query("INSERT INTO ticket_events (ticket_id, at, actor, note) VALUES ($1, $2, $3, $4)", [id.toUpperCase(), now.toISOString(), actor, `Escalated: ${reason}`]);
      return this.getById(id, tx);
    });
  }

  async resolveById(id: string, resolution: string, actor: Actor, now = new Date(), q?: Queryable): Promise<Ticket> {
    return withTx(this.db, q, async (tx) => {
      const { rows } = await tx.query("UPDATE tickets SET status = 'resolved', resolution = $2, resolved_at = $3 WHERE id = $1 AND status <> 'resolved' RETURNING id", [id.toUpperCase(), resolution, now.toISOString()]);
      if (!rows.length) {
        const t = await this.getById(id, tx);
        throw new DomainError(`Ticket ${t.id} is already resolved.`);
      }
      await tx.query("INSERT INTO ticket_events (ticket_id, at, actor, note) VALUES ($1, $2, $3, $4)", [id.toUpperCase(), now.toISOString(), actor, `Resolved: ${resolution}`]);
      return this.getById(id, tx);
    });
  }
}
