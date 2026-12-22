import { config } from "../config.js";
import { logger, maskPhone, safeErrorFields } from "../logger.js";

const SEND_TIMEOUT_MS = 7000;

export interface Sender {
  sendText(to: string, body: string): Promise<{ waMessageId?: string } | void>;
}

export class WhatsAppClient implements Sender {
  async sendText(to: string, body: string): Promise<{ waMessageId?: string } | void> {
    if (!config.WA_ACCESS_TOKEN || !config.WA_PHONE_NUMBER_ID) {
      logger.warn({ to: maskPhone(to) }, "WhatsApp credentials missing; message not sent");
      // Throw so callers (like the admin API) can truthfully report that the customer was NOT notified.
      throw new Error("WhatsApp is not configured");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${config.WA_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.WA_ACCESS_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, text: { body } }),
        signal: controller.signal,
      });
      if (!res.ok) {
        logger.error({ status: res.status, to: maskPhone(to) }, "WhatsApp send failed");
        throw new Error(`WhatsApp send failed (${res.status})`);
      }
      const result = await res.json() as { messages?: Array<{ id?: string }> };
      return { waMessageId: result.messages?.[0]?.id };
    } catch (err) {
      logger.error({ ...safeErrorFields(err), to: maskPhone(to) }, "WhatsApp request failed");
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}
