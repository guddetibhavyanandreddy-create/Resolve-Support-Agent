import cors from "cors";
import express from "express";
import type { SupportAgent } from "./agent/graph.js";
import type { Services } from "./services/index.js";
import type { ChatStore } from "./store/chatStore.js";
import type { Sender } from "./whatsapp/client.js";
import { createAdminRouter } from "./admin/routes.js";
import { createWebhookRouter } from "./whatsapp/webhook.js";

export function createApp(deps: { agent: SupportAgent; store: ChatStore; services: Services; sender: Sender; adminApiKey?: string; dashboardOrigin?: string }) {
  const app = express();
  if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
  // Keep the raw body: Meta's signature is computed over the exact bytes.
  app.use(express.json({ verify: (req, _res, buf) => void (req.rawBody = buf) }));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/webhook", createWebhookRouter({ agent: deps.agent, store: deps.store, sender: deps.sender, services: deps.services }));
  // The browser blocks a dashboard on one address from calling an API on another unless the API says it is allowed.
  if (deps.dashboardOrigin) {
    const origins = deps.dashboardOrigin.split(",").map((o) => o.trim());
    app.use("/admin", cors({ origin: origins, allowedHeaders: ["Authorization", "Content-Type"] }));
  }
  app.use("/admin", createAdminRouter({ services: deps.services, sender: deps.sender, apiKey: deps.adminApiKey }));
  return app;
}
