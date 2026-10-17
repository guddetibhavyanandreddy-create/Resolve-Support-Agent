import { createInterface } from "node:readline/promises";
import { createSupportAgent } from "./agent/graph.js";
import { keyNameFor } from "./agent/model.js";
import { hasLlmKey, modelFromConfig } from "./agent/modelFromConfig.js";
import { config } from "./config.js";
import { connectDb, createCheckpointer } from "./db/connect.js";
import { runMigrations } from "./db/migrate.js";
import { createServices } from "./services/index.js";

// Terminal chat with the agent. No WhatsApp needed.
if (!hasLlmKey()) {
  console.error(`Set ${keyNameFor(config.LLM_PROVIDER)} in apps/api/.env first (LLM_PROVIDER=${config.LLM_PROVIDER}).`);
  process.exit(1);
}
const db = connectDb();
await runMigrations(db);
const services = createServices(db, config.BUSINESS_TZ, config.AUTO_REFUND_LIMIT_INR);
const agent = createSupportAgent({ model: modelFromConfig(), services, checkpointer: await createCheckpointer(db) });
const rl = createInterface({ input: process.stdin, output: process.stdout });

console.log(`${config.COMPANY_NAME} support assistant (Ctrl+C to quit)\n`);
rl.on("close", () => void db.close().then(() => process.exit(0)));
while (true) {
  const text = (await rl.question("You: ")).trim();
  if (!text) continue;
  console.log(`Bot: ${await agent.reply("cli-user", text)}\n`);
}
