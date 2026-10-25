import { config } from "../config.js";
import { buildTextWebhook } from "../whatsapp/payload.js";
import { signPayload } from "../whatsapp/signature.js";

// Sends a WhatsApp-shaped message to YOUR running API, signed like Meta signs it.
//   npm run simulate -- --from 919876543210 "refund my earbuds"
// If --from is a number on your Meta recipient list, the agent's reply arrives on that real phone.
const args = process.argv.slice(2);
const fromFlag = args.indexOf("--from");
const from = (fromFlag >= 0 ? args[fromFlag + 1] : process.env.SIMULATE_FROM)?.replace(/\D/g, "");
const text = args.filter((_, i) => i !== fromFlag && i !== fromFlag + 1).join(" ").trim();

if (!from || !text) {
  console.error('Usage: npm run simulate -- --from <country code + number, digits only> "your message"');
  console.error('Example: npm run simulate -- --from 919876543210 "show my orders"');
  process.exit(1);
}

const body = JSON.stringify(buildTextWebhook({ from, text }));
const headers: Record<string, string> = { "Content-Type": "application/json" };
if (config.WA_APP_SECRET) headers["X-Hub-Signature-256"] = signPayload(body, config.WA_APP_SECRET);

try {
  const res = await fetch(`http://localhost:${config.PORT}/webhook`, { method: "POST", headers, body });
  console.log(`API answered ${res.status}. Watch the API terminal for "message received" and "reply sent".`);
  if (res.status === 401) console.log("401 means the signature was rejected: WA_APP_SECRET differs between this terminal's .env and the running API. Restart the API.");
} catch {
  console.error(`Could not reach http://localhost:${config.PORT}. Is "npm run dev" running?`);
  process.exit(1);
}
