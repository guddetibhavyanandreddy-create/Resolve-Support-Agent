import { createApp } from "./app.js";
import { createSupportAgent } from "./agent/graph.js";
import { keyNameFor } from "./agent/model.js";
import { fallbackModelFromConfig, hasLlmKey, modelFromConfig } from "./agent/modelFromConfig.js";
import { assertProductionConfig, config } from "./config.js";
import { connectDb, createCheckpointer } from "./db/connect.js";
import { runMigrations } from "./db/migrate.js";
import { logger } from "./logger.js";
import { createServices } from "./services/index.js";
import { ChatStore } from "./store/chatStore.js";
import { WhatsAppClient } from "./whatsapp/client.js";

assertProductionConfig();
if (process.env.NODE_ENV === "production" && !config.DATABASE_CA_CERT?.trim()) {
  logger.warn("DATABASE_CA_CERT is not set; Postgres certificate verification is disabled");
}
if (!hasLlmKey()) logger.warn(`${keyNameFor(config.LLM_PROVIDER)} is not set; the agent will fail until you add it to .env`);
if (!config.ADMIN_API_KEY) logger.warn("ADMIN_API_KEY is not set; /admin endpoints are disabled");

const db = connectDb();
const applied = await runMigrations(db); // creates or updates tables on startup
if (applied.length) logger.info({ applied }, "database migrated");

const services = createServices(db, config.BUSINESS_TZ, config.AUTO_REFUND_LIMIT_INR);
const checkpointer = await createCheckpointer(db);

const app = createApp({
  agent: createSupportAgent({ model: modelFromConfig(), fallbackModel: fallbackModelFromConfig(), services, checkpointer }),
  store: new ChatStore(),
  services,
  sender: new WhatsAppClient(),
  adminApiKey: config.ADMIN_API_KEY,
  dashboardOrigin: config.DASHBOARD_ORIGIN,
});

const server = app.listen(config.PORT, () => logger.info(`API running on port ${config.PORT} using ${config.LLM_PROVIDER} + Postgres`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => void db.close().then(() => process.exit(0)));
  });
}
