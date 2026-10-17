import { createApp } from "./app.js";
import { createSupportAgent } from "./agent/graph.js";
import { keyNameFor } from "./agent/model.js";
import { hasLlmKey, modelFromConfig } from "./agent/modelFromConfig.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { createServices } from "./services/index.js";
import { ChatStore } from "./store/chatStore.js";
import { WhatsAppClient } from "./whatsapp/client.js";

if (!hasLlmKey()) logger.warn(`${keyNameFor(config.LLM_PROVIDER)} is not set; the agent will fail until you add it to .env`);
if (!config.ADMIN_API_KEY) logger.warn("ADMIN_API_KEY is not set; /admin endpoints are disabled");

const services = createServices(config.BUSINESS_TZ, config.AUTO_REFUND_LIMIT_INR);
const model = modelFromConfig();

const app = createApp({
  agent: createSupportAgent({ model, services }),
  store: new ChatStore(),
  services,
  sender: new WhatsAppClient(),
  adminApiKey: config.ADMIN_API_KEY,
});

app.listen(config.PORT, () => logger.info(`API running on port ${config.PORT} using ${config.LLM_PROVIDER}`));
