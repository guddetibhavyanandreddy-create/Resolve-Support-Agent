import { ChatAnthropic } from "@langchain/anthropic";
import { createInterface } from "node:readline/promises";
import { createSupportAgent } from "./agent/graph.js";
import { config } from "./config.js";
import { createServices } from "./services/index.js";

// Terminal chat with the agent. No WhatsApp needed.
if (!config.ANTHROPIC_API_KEY) {
  console.error("Set ANTHROPIC_API_KEY in apps/api/.env first.");
  process.exit(1);
}
const services = createServices(config.BUSINESS_TZ, config.AUTO_REFUND_LIMIT_INR);
const model = new ChatAnthropic({ model: config.ANTHROPIC_MODEL, apiKey: config.ANTHROPIC_API_KEY, maxTokens: 1000 });
const agent = createSupportAgent({ model, services });
const rl = createInterface({ input: process.stdin, output: process.stdout });

console.log(`${config.COMPANY_NAME} support assistant (Ctrl+C to quit)\n`);
while (true) {
  const text = (await rl.question("You: ")).trim();
  if (!text) continue;
  console.log(`Bot: ${await agent.reply("cli-user", text)}\n`);
}
