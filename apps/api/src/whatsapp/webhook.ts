import { Router } from "express";
import { FALLBACK_REPLY, type SupportAgent } from "../agent/graph.js";
import { config } from "../config.js";
import { logger,maskPhone } from "../logger.js";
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

export function createWebhookRouter(deps: { agent: SupportAgent; store: ChatStore; sender: Sender }) {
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

  /** A failed send (expired token, recipient not allowed...) is logged, never thrown, so one bad message cannot crash the handler. */
  async function send(to: string, body: string, log: typeof logger): Promise<void> {
    try {
      await deps.sender.sendText(to, body);
      log.info("reply sent");
    } catch (err) {
      log.error({ reason: err instanceof Error ? err.message : String(err) }, "reply could not be delivered");
    }
  }

  async function handleMessage(msg: WaMessage): Promise<void> {
    if (!deps.store.markProcessed(msg.id)) return; // duplicate delivery
    const log = logger.child({ from: maskPhone(msg.from), messageId: msg.id });
    log.info({ type: msg.type }, "message received"); // never log the text itself: it is customer data

    if (!deps.store.allow(msg.from)) {
      log.warn("rate limited");
      return send(msg.from, "You're sending messages very quickly. Please try again in a bit.", log);
    }
    if (msg.type !== "text" || !msg.text) {
      return send(msg.from, "I can only read text messages for now.", log);
    }

    let reply = FALLBACK_REPLY;
    try {
      reply = (await deps.agent.reply(msg.from, msg.text.body)) || FALLBACK_REPLY;
    } catch (err) {
      log.error({ err }, "agent failed");
    }
    await send(msg.from, reply, log);
  }

  return router;
}
