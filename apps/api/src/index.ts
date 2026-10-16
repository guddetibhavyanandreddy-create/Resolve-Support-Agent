import Anthropic from "@anthropic-ai/sdk";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { BookingRepo } from "./services/bookings.js";
import { ChatStore } from "./store/chatStore.js";
import { WhatsAppClient } from "./whatsapp/client.js";

if (!config.ANTHROPIC_API_KEY) logger.warn("ANTHROPIC_API_KEY is not set; the agent will fail until you add it to .env");

const app = createApp({
  llm: new Anthropic({ apiKey: config.ANTHROPIC_API_KEY ?? "missing-key" }),
  store: new ChatStore(),
  bookings: new BookingRepo(config.BUSINESS_TZ),
  sender: new WhatsAppClient(),
});

app.listen(config.PORT, () => logger.info(`API running on port ${config.PORT}`));
