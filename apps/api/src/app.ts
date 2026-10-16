import express from "express";
import type { LLM } from "./agent/agent.js";
import type { BookingRepo } from "./services/bookings.js";
import type { ChatStore } from "./store/chatStore.js";
import type { Sender } from "./whatsapp/client.js";
import { createWebhookRouter } from "./whatsapp/webhook.js";

export function createApp(deps: { llm: LLM; store: ChatStore; bookings: BookingRepo; sender: Sender }) {
  const app = express();
  // Keep the raw body: Meta's signature is computed over the exact bytes.
  app.use(express.json({ verify: (req, _res, buf) => void (req.rawBody = buf) }));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/webhook", createWebhookRouter(deps));
  return app;
}
