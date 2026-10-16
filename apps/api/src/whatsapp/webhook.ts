import { Router } from "express";
import { runAgent, FALLBACK_REPLY, type LLM } from "../agent/agent.js";
import { config } from "../config.js";
import { logger } from "../logger.js";
import type { BookingRepo } from "../services/bookings.js";
import type { ChatStore } from "../store/chatStore.js";
import type { Sender } from "./client.js";
import { verifySignature } from "./signature.js";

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

export function createWebhookRouter(deps: { llm: LLM; store: ChatStore; bookings: BookingRepo; sender: Sender }) {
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
    for (const msg of messages) void handleMessage(msg).catch((err) => logger.error({ err }, "handler crashed"));
  });

  async function handleMessage(msg: WaMessage): Promise<void> {
    if (!deps.store.markProcessed(msg.id)) return; // duplicate delivery
    const log = logger.child({ from: msg.from, messageId: msg.id });

    if (!deps.store.allow(msg.from)) {
      log.warn("rate limited");
      return deps.sender.sendText(msg.from, "You're sending messages very quickly. Please try again in a bit.");
    }
    if (msg.type !== "text" || !msg.text) {
      return deps.sender.sendText(msg.from, "I can only read text messages for now.");
    }

    try {
      const reply = await runAgent({ userId: msg.from, text: msg.text.body, llm: deps.llm, store: deps.store, bookings: deps.bookings });
      await deps.sender.sendText(msg.from, reply || FALLBACK_REPLY);
    } catch (err) {
      log.error({ err }, "agent failed");
      await deps.sender.sendText(msg.from, FALLBACK_REPLY);
    }
  }

  return router;
}
