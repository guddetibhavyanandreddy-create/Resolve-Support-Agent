import Anthropic from "@anthropic-ai/sdk";
import { createInterface } from "node:readline/promises";
import { runAgent } from "./agent/agent.js";
import { config } from "./config.js";
import { BookingRepo } from "./services/bookings.js";
import { ChatStore } from "./store/chatStore.js";

// Terminal chat with the agent. No WhatsApp needed.
if (!config.ANTHROPIC_API_KEY) {
  console.error("Set ANTHROPIC_API_KEY in apps/api/.env first.");
  process.exit(1);
}
const llm = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY });
const store = new ChatStore();
const bookings = new BookingRepo(config.BUSINESS_TZ);
const rl = createInterface({ input: process.stdin, output: process.stdout });

console.log("Luma Salon assistant (Ctrl+C to quit)\n");
while (true) {
  const text = (await rl.question("You: ")).trim();
  if (!text) continue;
  console.log(`Bot: ${await runAgent({ userId: "cli-user", text, llm, store, bookings })}\n`);
}
