import { z } from "zod";
import { tool } from "@langchain/core/tools";
import type { RunnableConfig } from "@langchain/core/runnables";
import { DomainError } from "../services/errors.js";
import type { Services } from "../services/index.js";
import { CATEGORIES, PRIORITIES } from "../services/tickets.js";

const orderId = z.string().describe("Order id, e.g. ORD-1001");
const ticketId = z.string().describe("Ticket id, e.g. TKT-0001");

export const schemas = {
  search_faq: z.object({ query: z.string().min(2).max(200).describe("The customer's question in a few keywords") }),
  list_my_orders: z.object({}),
  get_order: z.object({ order_id: orderId }),
  check_refund_eligibility: z.object({ order_id: orderId }),
  cancel_order: z.object({ order_id: orderId, reason: z.string().min(3).max(300) }),
  request_refund: z.object({ order_id: orderId, reason: z.string().min(5).max(500).describe("Why the customer wants a refund") }),
  create_ticket: z.object({
    category: z.enum(CATEGORIES),
    priority: z.enum(PRIORITIES).default("normal"),
    subject: z.string().min(3).max(120),
    description: z.string().min(10).max(1000).describe("What happened and what the customer wants"),
    order_id: orderId.optional(),
  }),
  list_my_tickets: z.object({}),
  get_ticket: z.object({ ticket_id: ticketId }),
  escalate_to_human: z.object({ ticket_id: ticketId, reason: z.string().min(5).max(300) }),
} as const;

type ToolName = keyof typeof schemas;

export const descriptions: Record<ToolName, string> = {
  search_faq: "Search the company knowledge base for policies (shipping, returns, refunds, warranty, payments, hours).",
  list_my_orders: "List the current customer's orders with status.",
  get_order: "Get full details of one of the customer's orders, including tracking.",
  check_refund_eligibility: "Check whether an order is eligible for a refund under policy.",
  cancel_order: "Cancel an order that has not shipped yet. Only after the customer confirmed.",
  request_refund: "File a refund for a delivered order. Auto-approves small in-policy refunds; larger ones go to a human. Only after the customer confirmed.",
  create_ticket: "Open a support ticket for issues that are not a refund or cancellation (delivery, product, billing, other). Only after the customer confirmed the issue.",
  list_my_tickets: "List the current customer's tickets and their status.",
  get_ticket: "Get the status of one of the customer's tickets.",
  escalate_to_human: "Hand the ticket to a human support agent.",
};

export interface ToolContext {
  phone: string; // taken from WhatsApp, never from the model
  services: Services;
  now: Date;
}

/** Runs a tool. Validation and business-rule errors are returned to the model, not thrown. */
export async function executeTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<{ ok: boolean; data: unknown }> {
  if (!(name in schemas)) return { ok: false, data: `Unknown tool ${name}` };
  const tool = name as ToolName;
  const parsed = schemas[tool].safeParse(rawInput);
  if (!parsed.success) return { ok: false, data: `Invalid input: ${parsed.error.message}` };

  const { orders, tickets, kb, resolution } = ctx.services;
  const phone = ctx.phone;
  const input = parsed.data as any;

  try {
    switch (tool) {
      case "search_faq": {
        const results = kb.search(input.query);
        return { ok: true, data: results.length ? results : "No matching article. Offer to create a ticket." };
      }
      case "list_my_orders":
        return { ok: true, data: await orders.listForPhone(phone) };
      case "get_order":
        return { ok: true, data: await orders.get(input.order_id, phone) };
      case "check_refund_eligibility":
        return { ok: true, data: await orders.refundEligibility(input.order_id, phone, ctx.now) };
      case "cancel_order": {
        const { order, ticket } = await resolution.cancelOrder(phone, input.order_id, input.reason, ctx.now);
        return { ok: true, data: { orderId: order.id, status: order.status, ticketId: ticket.id } };
      }
      case "request_refund": {
        const { refund, ticket, message } = await resolution.requestRefund(phone, input.order_id, input.reason, ctx.now);
        return { ok: true, data: { refundId: refund.id, refundStatus: refund.status, amountInr: refund.amountInr, ticketId: ticket.id, ticketStatus: ticket.status, message } };
      }
      case "create_ticket": {
        if (input.order_id) await orders.get(input.order_id, phone); // ownership check
        return {
          ok: true,
          data: await tickets.create(
            { phone, category: input.category, priority: input.priority, subject: input.subject, description: input.description, orderId: input.order_id?.toUpperCase() },
            ctx.now,
          ),
        };
      }
      case "list_my_tickets":
        return { ok: true, data: await tickets.listForPhone(phone) };
      case "get_ticket":
        return { ok: true, data: await tickets.get(input.ticket_id, phone) };
      case "escalate_to_human":
        return { ok: true, data: await tickets.escalate(input.ticket_id, phone, input.reason, ctx.now) };
    }
  } catch (err) {
    if (err instanceof DomainError) return { ok: false, data: err.message };
    throw err;
  }
}

/**
 * Wraps our zod-validated tools as LangChain tools.
 * The customer's phone number comes from the graph's runtime config (set by the webhook),
 * never from the model's arguments.
 */
export function createLangChainTools(services: Services) {
  return (Object.keys(schemas) as ToolName[]).map((name) =>
    tool(
      async (input: unknown, config?: RunnableConfig) => {
        const { phone, now } = (config?.configurable ?? {}) as { phone?: string; now?: string };
        if (!phone) throw new Error("Missing customer phone in config.configurable");
        const out = await executeTool(name, input, { phone, services, now: now ? new Date(now) : new Date() });
        return out.ok ? JSON.stringify(out.data) : `Error: ${String(out.data)}`;
      },
      { name, description: descriptions[name], schema: schemas[name] as any },
    ),
  );
}
