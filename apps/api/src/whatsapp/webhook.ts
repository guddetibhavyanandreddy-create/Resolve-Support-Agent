import { Router } from "express";
import { AGENT_DEADLINE_MS, FALLBACK_REPLY, type SupportAgent } from "../agent/graph.js";
import { config } from "../config.js";
import { logger, maskPhone, safeErrorFields } from "../logger.js";
import type { ChatStore } from "../store/chatStore.js";
import type { Sender } from "./client.js";
import { verifySignature } from "./signature.js";
import type { Services } from "../services/index.js";

declare module "node:http" {
  interface IncomingMessage {
    rawBody?: Buffer;
  }
}

interface WaMessage {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
}

const WEBHOOK_DEADLINE_MS = 55_000;
const DB_OPERATION_TIMEOUT_MS = 2000;

async function beforeDeadline<T>(promise: Promise<T>, deadlineAt: number): Promise<T> {
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) throw new Error("Operation deadline exceeded");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Operation deadline exceeded")), remaining);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createWebhookRouter(deps: { agent: SupportAgent; store: ChatStore; sender: Sender; services?: Services }) {
  const router = Router();

  // Meta calls this once when you register the webhook.
  router.get("/", (req, res) => {
    if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === config.WA_VERIFY_TOKEN) {
      return res.status(200).send(String(req.query["hub.challenge"]));
    }
    res.sendStatus(403);
  });

  router.post("/", (req, res) => {
    if (config.WA_APP_SECRET && !verifySignature(req.rawBody, req.header("x-hub-signature-256"), config.WA_APP_SECRET)) {
      logger.warn("rejected webhook with bad signature");
      return res.sendStatus(401);
    }
    res.sendStatus(200); // ack fast; do the slow work after

    const messages: WaMessage[] = (req.body?.entry ?? []).flatMap((e: any) =>
      (e.changes ?? []).flatMap((c: any) => c.value?.messages ?? []),
    );
    for (const msg of messages) void handleMessage(msg).catch((err) => logger.error(safeErrorFields(err), "handler crashed"));
  });

  /** A failed send is logged and persisted as a failed outbound message, never thrown. */
  async function send(to: string, body: string, log: typeof logger, deadlineAt: number): Promise<boolean> {
    const services = deps.services;
    let pendingId: number | undefined;
    if (services?.conversations) {
      try {
        const pending = await beforeDeadline(
          services.conversations.saveOutboundForPhone(to, "bot", body, undefined, "pending"),
          Math.min(deadlineAt, Date.now() + DB_OPERATION_TIMEOUT_MS),
        );
        pendingId = pending?.id;
      } catch (err) {
        log.error(safeErrorFields(err), "outbound message could not be recorded");
      }
    }
    let sent: Awaited<ReturnType<Sender["sendText"]>>;
    try {
      sent = await deps.sender.sendText(to, body);
      log.info("reply sent");
    } catch (err) {
      if (pendingId && services?.conversations) {
        try {
          await beforeDeadline(
            services.conversations.updateOutboundStatus(pendingId, "failed", undefined),
            Math.min(deadlineAt, Date.now() + DB_OPERATION_TIMEOUT_MS),
          );
        } catch (updateError) {
          log.error(safeErrorFields(updateError), "outbound failure status could not be recorded");
        }
      }
      log.error(safeErrorFields(err), "reply could not be delivered");
      return false;
    }
    if (pendingId && services?.conversations) {
      try {
        await beforeDeadline(
          services.conversations.updateOutboundStatus(pendingId, "sent", sent && "waMessageId" in sent ? sent.waMessageId : undefined),
          Math.min(deadlineAt, Date.now() + DB_OPERATION_TIMEOUT_MS),
        );
      } catch (err) {
        log.error(safeErrorFields(err), "outbound success status could not be recorded");
      }
    }
    return true;
  }

  async function markInboundStatus(
    messageId: number,
    status: "processed" | "failed",
    log: typeof logger,
    deadlineAt: number,
    services: Services,
  ) {
    try {
      await beforeDeadline(
        services.conversations.markInbound(messageId, status),
        Math.min(deadlineAt, Date.now() + DB_OPERATION_TIMEOUT_MS),
      );
    } catch (err) {
      log.error(safeErrorFields(err), "inbound status could not be recorded");
    }
  }

  async function humanTakeoverActive(conversationId: string, services: Services, deadlineAt: number): Promise<boolean> {
    return (await beforeDeadline(
      services.conversations.getHumanTakeover(conversationId),
      Math.min(deadlineAt, Date.now() + DB_OPERATION_TIMEOUT_MS),
    )) === true;
  }

  async function handleMessage(msg: WaMessage): Promise<void> {
    const deadlineAt = Date.now() + WEBHOOK_DEADLINE_MS;
    const log = logger.child({ from: maskPhone(msg.from), messageId: msg.id });
    log.info({ type: msg.type }, "message received"); // never log the text itself: it is customer data
    const services = deps.services;
    if (!services?.conversations && !deps.store.markProcessed(msg.id)) return;

    let inboundMessageId: number | undefined;
    let conversationId: string | undefined;
    if (services?.conversations) {
      let claim: Awaited<ReturnType<Services["conversations"]["claimInbound"]>>;
      try {
        claim = await beforeDeadline(
          services.conversations.claimInbound(msg.from, msg.id, msg.type === "text" && msg.text ? msg.text.body : ""),
          Math.min(deadlineAt, Date.now() + DB_OPERATION_TIMEOUT_MS),
        );
      } catch (err) {
        log.error(safeErrorFields(err), "inbound message could not be claimed");
        await send(msg.from, FALLBACK_REPLY, log, deadlineAt);
        return;
      }
      if (!claim.claimed) return;
      inboundMessageId = claim.messageId;
      conversationId = claim.conversationId;

      if (await humanTakeoverActive(claim.conversationId, services, deadlineAt)) {
        log.info("human takeover active; inbound message queued for human");
        await markInboundStatus(claim.messageId!, "processed", log, deadlineAt, services);
        return;
      }

      if (!msg.text || msg.type !== "text") {
        const delivered = await send(msg.from, "I can only read text messages for now.", log, deadlineAt);
        await markInboundStatus(claim.messageId!, delivered ? "processed" : "failed", log, deadlineAt, services);
        return;
      }

      if (!deps.store.allow(msg.from)) {
        log.warn("rate limited");
        const delivered = await send(msg.from, "You're sending messages very quickly. Please try again in a bit.", log, deadlineAt);
        await markInboundStatus(claim.messageId!, delivered ? "processed" : "failed", log, deadlineAt, services);
        return;
      }
    }

    if (!services?.conversations && !deps.store.allow(msg.from)) {
      log.warn("rate limited");
      await send(msg.from, "You're sending messages very quickly. Please try again in a bit.", log, deadlineAt);
      return;
    }
    if (!msg.text || msg.type !== "text") {
      if (inboundMessageId && services?.conversations) {
        const delivered = await send(msg.from, "I can only read text messages for now.", log, deadlineAt);
        await markInboundStatus(inboundMessageId, delivered ? "processed" : "failed", log, deadlineAt, services);
        return;
      }
      await send(msg.from, "I can only read text messages for now.", log, deadlineAt);
      return;
    }

    let reply = FALLBACK_REPLY;
    try {
      const agentDeadlineAt = Math.min(deadlineAt - 15_000, Date.now() + AGENT_DEADLINE_MS);
      reply = (await beforeDeadline(
        deps.agent.reply(msg.from, msg.text.body, new Date(), agentDeadlineAt),
        agentDeadlineAt,
      )) || FALLBACK_REPLY;
    } catch (err) {
      log.error(safeErrorFields(err), "agent failed");
      reply = FALLBACK_REPLY;
    }

    if (reply === FALLBACK_REPLY && inboundMessageId && services?.conversations) {
      try {
        const ticketDeadlineAt = Math.min(deadlineAt - 10_000, Date.now() + 6000);
        await beforeDeadline(
          services.conversations.ensureFallbackTicket(inboundMessageId, msg.from, msg.text.body, services.tickets),
          ticketDeadlineAt,
        );
      } catch (err) {
        log.error(safeErrorFields(err), "fallback follow-up ticket could not be created");
      }
    }

    if (
      inboundMessageId !== undefined &&
      conversationId &&
      services?.conversations &&
      await humanTakeoverActive(conversationId, services, deadlineAt)
    ) {
      log.info("human takeover active; bot reply skipped");
      await markInboundStatus(inboundMessageId, "processed", log, deadlineAt, services);
      return;
    }

    const delivered = await send(msg.from, reply, log, deadlineAt);
    if (inboundMessageId && services?.conversations) {
      await markInboundStatus(inboundMessageId, delivered ? "processed" : "failed", log, deadlineAt, services);
    }
  }

  return router;
}
