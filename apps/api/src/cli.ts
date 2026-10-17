import { createInterface } from "node:readline/promises";
import { createSupportAgent } from "./agent/graph.js";
import { keyNameFor } from "./agent/model.js";
import { hasLlmKey, modelFromConfig } from "./agent/modelFromConfig.js";
import { config } from "./config.js";
import { createServices } from "./services/index.js";

// Terminal chat with the agent. No WhatsApp needed.
if (!hasLlmKey()) {
  console.error(`Set ${keyNameFor(config.LLM_PROVIDER)} in apps/api/.env first (LLM_PROVIDER=${config.LLM_PROVIDER}).`);
  process.exit(1);
}
const services = createServices(config.BUSINESS_TZ, config.AUTO_REFUND_LIMIT_INR);
const model = modelFromConfig();
const agent = createSupportAgent({ model, services });
const rl = createInterface({ input: process.stdin, output: process.stdout });

console.log(`${config.COMPANY_NAME} support assistant (Ctrl+C to quit)\n`);
while (true) {
  const text = (await rl.question("You: ")).trim();
  if (!text) continue;
  console.log(`Bot: ${await agent.reply("cli-user", text)}\n`);
}
