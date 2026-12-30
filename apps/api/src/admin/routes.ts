import { createHash, timingSafeEqual } from "node:crypto";
import rateLimit from "express-rate-limit";
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { logger, maskPhone, safeErrorFields } from "../logger.js";
import { DomainError } from "../services/errors.js";
import type { Services } from "../services/index.js";
import type { RefundStatus } from "../services/refunds.js";
import type { TicketStatus } from "../services/tickets.js";
import type { Sender } from "../whatsapp/client.js";

const pid = (req: Request) => String(req.params.id);
const sha = (v: string) => createHash("sha256").update(v).digest();

function failedAdminAuthLimit(apiKey?: string): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skip: () => !apiKey,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.locals.adminAuthenticated === true,
    handler: (_req, res) => res.status(429).json({ error: "Too many failed admin key attempts. Wait before trying again." }),
  });
}

/** Bearer-token auth with a constant-time comparison. Disabled (503) until ADMIN_API_KEY is configured. */
function auth(apiKey?: string): RequestHandler {
  return (req, res, next) => {
    if (!apiKey) return void res.status(503).json({ error: "Admin API disabled. Set ADMIN_API_KEY." });
    const token = (req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!timingSafeEqual(sha(token), sha(apiKey))) return void res.status(401).json({ error: "Unauthorized" });
    res.locals.adminAuthenticated = true;
    next();
  };
}

const wrap = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof DomainError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof z.ZodError) return void res.status(400).json({ error: "Invalid body", details: err.issues });
    next(err);
  }
};

const TICKET_STATUSES = ["open", "escalated", "resolved"] as const;
const REFUND_STATUSES = ["approved", "pending_review", "rejected"] as const;

export function createAdminRouter(deps: { services: Services; sender: Sender; apiKey?: string }) {
  const { tickets, refunds, resolution, conversations } = deps.services;
  const router = Router();
  router.use(failedAdminAuthLimit(deps.apiKey));
  router.use(auth(deps.apiKey));

  /** Tell the customer about the outcome. A failed notification never fails the admin action. */
  async function notify(phone: string, body: string): Promise<boolean> {
    let pendingId: number | undefined;
    if (conversations) {
      const pending = await conversations.saveOutboundForPhone(phone, "human", body, undefined, "pending");
      pendingId = pending?.id;
    }
    try {
      const sent = await deps.sender.sendText(phone, body);
      if (pendingId && conversations) {
        await conversations.updateOutboundStatus(pendingId, "sent", sent && "waMessageId" in sent ? sent.waMessageId : undefined);
      }
      return true;
    } catch (err) {
      if (pendingId && conversations) {
        await conversations.updateOutboundStatus(pendingId, "failed", undefined);
      }
      logger.error({ ...safeErrorFields(err), phone: maskPhone(phone) }, "customer notification failed");
      return false;
    }
  }

  router.get("/conversations", wrap(async (_req, res) => {
    res.json(await conversations.list());
  }));

  router.get("/conversations/:id/messages", wrap(async (req, res) => {
    const conversation = await conversations.get(pid(req));
    if (!conversation) return void res.sendStatus(404);
    res.json(await conversations.messages(pid(req)));
  }));

  router.patch("/conversations/:id/takeover", wrap(async (req, res) => {
    const { active } = z.object({ active: z.boolean() }).strict().parse(req.body);
    const updated = await conversations.setHumanTakeover(pid(req), active);
    if (!updated) return void res.sendStatus(404);
    res.json({ active });
  }));

  router.post("/conversations/:id/messages", wrap(async (req, res) => {
    const conversationId = pid(req);
    const { text } = z.object({ text: z.string().trim().min(1).max(4096) }).strict().parse(req.body);
    const conversation = await conversations.get(conversationId);
    if (!conversation) return void res.sendStatus(404);
    if (!(await conversations.getHumanTakeover(conversationId))) {
      return void res.status(409).json({ error: "Human takeover is not active for this conversation" });
    }

    const message = await conversations.saveHumanMessage(conversationId, text);
    if (!(await conversations.getHumanTakeover(conversationId))) {
      await conversations.updateOutboundStatus(message.id, "failed", undefined);
      return void res.status(409).json({ error: "Human takeover ended before the reply could be sent" });
    }

    let sent: Awaited<ReturnType<Sender["sendText"]>>;
    try {
      sent = await deps.sender.sendText(conversation.phone, text);
    } catch (err) {
      try {
        await conversations.updateOutboundStatus(message.id, "failed", undefined);
      } catch (statusError) {
        logger.error({ ...safeErrorFields(statusError), phone: maskPhone(conversation.phone) }, "human reply failure status could not be recorded");
      }
      logger.error({ ...safeErrorFields(err), phone: maskPhone(conversation.phone) }, "human reply could not be delivered");
      return void res.status(502).json({ error: "Human reply could not be delivered", notified: false });
    }

    try {
      await conversations.updateOutboundStatus(message.id, "sent", sent && "waMessageId" in sent ? sent.waMessageId : undefined);
    } catch (err) {
      logger.error({ ...safeErrorFields(err), phone: maskPhone(conversation.phone) }, "human reply success status could not be recorded");
    }
    res.status(201).json({ notified: true, messageId: message.id });
  }));

  router.get("/stats", wrap(async (_req, res) => {
    const all = await tickets.all();
    const count = <T extends string>(items: T[]) => items.reduce<Record<string, number>>((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
    const approved = await refunds.all("approved");
    const allRefunds = await refunds.all();
    res.json({
      tickets: { total: all.length, byStatus: count(all.map((t) => t.status)), byCategory: count(all.map((t) => t.category)) },
      refunds: {
        byStatus: count(allRefunds.map((r) => r.status)),
        refundedInr: approved.reduce((s, r) => s + r.amountInr, 0),
        autoApproved: approved.filter((r) => r.decidedBy === "auto").length,
        manuallyApproved: approved.filter((r) => r.decidedBy === "admin").length,
      },
      autoResolutionRate: all.length ? Number((all.filter((t) => t.status === "resolved" && t.events.every((e) => e.actor !== "admin")).length / all.length).toFixed(2)) : 0,
    });
  }));

  router.get("/tickets", wrap(async (req, res) => {
    const status = z.enum(TICKET_STATUSES).optional().parse(req.query.status) as TicketStatus | undefined;
    res.json(await tickets.all(status));
  }));

  router.get("/tickets/:id", wrap(async (req, res) => void res.json(await tickets.getById(pid(req)))));

  router.post("/tickets/:id/resolve", wrap(async (req, res) => {
    const { resolution: note } = z.object({ resolution: z.string().min(3).max(500) }).parse(req.body);
    const ticket = await tickets.resolveById(pid(req), note, "admin");
    const notified = await notify(ticket.phone, `Update on ticket ${ticket.id}: ${note}`);
    res.json({ ticket, notified });
  }));

  router.get("/refunds", wrap(async (req, res) => {
    const status = z.enum(REFUND_STATUSES).optional().parse(req.query.status) as RefundStatus | undefined;
    res.json(await refunds.all(status));
  }));

  router.post("/refunds/:id/approve", wrap(async (req, res) => {
    const { note } = z.object({ note: z.string().max(300).optional() }).parse(req.body ?? {});
    const { refund, ticket } = await resolution.approveRefund(pid(req), note);
    const notified = await notify(refund.phone, `Good news: your refund of Rs ${refund.amountInr} for order ${refund.orderId} is approved. It reaches your payment method in 5-7 business days.`);
    res.json({ refund, ticket, notified });
  }));

  router.post("/refunds/:id/reject", wrap(async (req, res) => {
    const { reason } = z.object({ reason: z.string().min(3).max(300) }).parse(req.body);
    const { refund, ticket } = await resolution.rejectRefund(pid(req), reason);
    const notified = await notify(refund.phone, `Update on your refund request for order ${refund.orderId}: we couldn't approve it. ${reason}`);
    res.json({ refund, ticket, notified });
  }));

  return router;
}
