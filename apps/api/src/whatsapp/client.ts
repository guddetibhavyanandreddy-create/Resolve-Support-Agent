import { config } from "../config.js";
import { logger } from "../logger.js";

export interface Sender {
  sendText(to: string, body: string): Promise<void>;
}

export class WhatsAppClient implements Sender {
  async sendText(to: string, body: string): Promise<void> {
    if (!config.WA_ACCESS_TOKEN || !config.WA_PHONE_NUMBER_ID) {
      logger.warn({ to, body }, "WhatsApp credentials missing; reply not sent (dev mode)");
      return;
    }
    const res = await fetch(`https://graph.facebook.com/v21.0/${config.WA_PHONE_NUMBER_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.WA_ACCESS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to, text: { body } }),
    });
    if (!res.ok) logger.error({ status: res.status, body: await res.text() }, "WhatsApp send failed");
  }
}
