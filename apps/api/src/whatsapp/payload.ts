import { randomUUID } from "node:crypto";

/** A text message shaped exactly like the JSON Meta's Cloud API posts to the webhook. */
export function buildTextWebhook(opts: { from: string; text: string; messageId?: string; phoneNumberId?: string; name?: string }) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "SIMULATED_WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550000000", phone_number_id: opts.phoneNumberId ?? "SIMULATED_PHONE_NUMBER_ID" },
              contacts: [{ profile: { name: opts.name ?? "Test Customer" }, wa_id: opts.from }],
              messages: [
                {
                  from: opts.from,
                  id: opts.messageId ?? `wamid.SIM${randomUUID()}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: opts.text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}
