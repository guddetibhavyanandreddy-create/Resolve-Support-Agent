import { DomainError } from "./errors.js";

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

export class TicketRepo {
  private tickets: Ticket[] = [];
  private seq = 1;

  create(
    input: { phone: string; category: Category; priority: Priority; subject: string; description: string; orderId?: string },
    now = new Date(),
    actor: Actor = "agent",
  ): Ticket {
    const open = this.tickets.filter((t) => t.phone === input.phone && t.status !== "resolved");
    const duplicate = input.orderId ? this.findOpen(input.phone, input.orderId, input.category) : undefined;
    if (duplicate) {
      throw new DomainError(`An open ${input.category} ticket (${duplicate.id}) already exists for ${input.orderId}.`);
    }
    if (open.length >= MAX_OPEN_PER_CUSTOMER) {
      throw new DomainError(`The customer already has ${MAX_OPEN_PER_CUSTOMER} open tickets. Escalate to a human instead.`);
    }
    const ticket: Ticket = {
      ...input,
      id: `TKT-${String(this.seq++).padStart(4, "0")}`,
      status: "open",
      createdAt: now.toISOString(),
      events: [{ at: now.toISOString(), actor, note: "Ticket created" }],
    };
    this.tickets.push(ticket);
    return ticket;
  }

  findOpen(phone: string, orderId: string, category: Category): Ticket | undefined {
    return this.tickets.find((t) => t.phone === phone && t.orderId === orderId && t.category === category && t.status !== "resolved");
  }

  listForPhone(phone: string): Ticket[] {
    return this.tickets.filter((t) => t.phone === phone);
  }

  /** Customer-scoped lookup. */
  get(id: string, phone: string): Ticket {
    const t = this.tickets.find((x) => x.id === id.toUpperCase() && x.phone === phone);
    if (!t) throw new DomainError(`No ticket ${id} found for this customer.`, 404);
    return t;
  }

  /** Internal (admin/system) lookup. */
  getById(id: string): Ticket {
    const t = this.tickets.find((x) => x.id === id.toUpperCase());
    if (!t) throw new DomainError(`No ticket ${id} found.`, 404);
    return t;
  }

  all(status?: TicketStatus): Ticket[] {
    return status ? this.tickets.filter((t) => t.status === status) : [...this.tickets];
  }

  addEvent(id: string, actor: Actor, note: string, now = new Date()): void {
    this.getById(id).events.push({ at: now.toISOString(), actor, note });
  }

  /** Human handoff requested from the customer's chat. */
  escalate(id: string, phone: string, reason: string, now = new Date()): Ticket {
    this.get(id, phone);
    return this.escalateById(id, reason, "agent", now);
  }

  escalateById(id: string, reason: string, actor: Actor, now = new Date()): Ticket {
    const t = this.getById(id);
    if (t.status === "resolved") throw new DomainError(`Ticket ${t.id} is already resolved.`);
    if (t.status === "escalated") throw new DomainError(`Ticket ${t.id} is already escalated to a human.`);
    t.status = "escalated";
    t.escalationReason = reason;
    t.events.push({ at: now.toISOString(), actor, note: `Escalated: ${reason}` });
    return t;
  }

  resolveById(id: string, resolution: string, actor: Actor, now = new Date()): Ticket {
    const t = this.getById(id);
    if (t.status === "resolved") throw new DomainError(`Ticket ${t.id} is already resolved.`);
    t.status = "resolved";
    t.resolution = resolution;
    t.resolvedAt = now.toISOString();
    t.events.push({ at: now.toISOString(), actor, note: `Resolved: ${resolution}` });
    return t;
  }
}
