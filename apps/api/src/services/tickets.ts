import { DomainError } from "./errors.js";

export const CATEGORIES = ["refund", "delivery", "product_issue", "billing", "other"] as const;
export const PRIORITIES = ["low", "normal", "high"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Priority = (typeof PRIORITIES)[number];

export interface Ticket {
  id: string;
  phone: string;
  category: Category;
  priority: Priority;
  subject: string;
  description: string;
  orderId?: string;
  status: "open" | "escalated" | "resolved";
  escalationReason?: string;
  createdAt: string;
}

export const MAX_OPEN_PER_CUSTOMER = 5;

export class TicketRepo {
  private tickets: Ticket[] = [];
  private seq = 1;

  create(
    input: { phone: string; category: Category; priority: Priority; subject: string; description: string; orderId?: string },
    now = new Date(),
  ): Ticket {
    const open = this.tickets.filter((t) => t.phone === input.phone && t.status !== "resolved");
    const duplicate = input.orderId
      ? open.find((t) => t.orderId === input.orderId && t.category === input.category)
      : undefined;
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
    };
    this.tickets.push(ticket);
    return ticket;
  }

  listForPhone(phone: string): Ticket[] {
    return this.tickets.filter((t) => t.phone === phone);
  }

  get(id: string, phone: string): Ticket {
    const t = this.tickets.find((x) => x.id === id.toUpperCase() && x.phone === phone);
    if (!t) throw new DomainError(`No ticket ${id} found for this customer.`);
    return t;
  }

  /** Human handoff: flags the ticket so a support agent picks it up. */
  escalate(id: string, phone: string, reason: string): Ticket {
    const t = this.get(id, phone);
    if (t.status === "resolved") throw new DomainError(`Ticket ${id} is already resolved.`);
    if (t.status === "escalated") throw new DomainError(`Ticket ${id} is already escalated to a human.`);
    t.status = "escalated";
    t.escalationReason = reason;
    return t;
  }
}
