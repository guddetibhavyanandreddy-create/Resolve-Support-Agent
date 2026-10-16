import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import { BookingError, type BookingRepo } from "../services/bookings.js";

const date = z.string().describe("Date in YYYY-MM-DD format");

const schemas = {
  list_services: z.object({}),
  check_availability: z.object({ date }),
  book_appointment: z.object({
    service_id: z.string().describe("Service id, e.g. haircut"),
    date,
    time: z.string().regex(/^\d{2}:\d{2}$/).describe("Slot start in HH:MM, 24h"),
    customer_name: z.string().min(1).max(80),
  }),
  list_my_bookings: z.object({}),
  cancel_booking: z.object({ booking_id: z.string().describe("Booking id, e.g. BK0001") }),
} as const;

const descriptions: Record<keyof typeof schemas, string> = {
  list_services: "List the salon's services with duration and price.",
  check_availability: "List free appointment slots for a date.",
  book_appointment: "Book an appointment for the current customer. Only call after the customer confirmed details.",
  list_my_bookings: "List the current customer's upcoming confirmed bookings.",
  cancel_booking: "Cancel one of the current customer's bookings.",
};

export const toolDefinitions: Anthropic.Tool[] = (Object.keys(schemas) as (keyof typeof schemas)[]).map((name) => {
  const { $schema: _omit, ...input_schema } = z.toJSONSchema(schemas[name]) as Record<string, unknown>;
  return { name, description: descriptions[name], input_schema: input_schema as Anthropic.Tool.InputSchema };
});

export interface ToolContext {
  phone: string; // taken from WhatsApp, never from the model
  bookings: BookingRepo;
  now: Date;
}

/** Runs a tool. Validation failures and business-rule errors are returned to the model, not thrown. */
export function executeTool(name: string, rawInput: unknown, ctx: ToolContext): { ok: boolean; data: unknown } {
  if (!(name in schemas)) return { ok: false, data: `Unknown tool ${name}` };
  const tool = name as keyof typeof schemas;
  const parsed = schemas[tool].safeParse(rawInput);
  if (!parsed.success) return { ok: false, data: `Invalid input: ${parsed.error.message}` };

  try {
    const input = parsed.data as Record<string, string>;
    switch (tool) {
      case "list_services":
        return { ok: true, data: ctx.bookings.listServices() };
      case "check_availability":
        return { ok: true, data: { date: input.date, freeSlots: ctx.bookings.getAvailability(input.date, ctx.now) } };
      case "book_appointment":
        return {
          ok: true,
          data: ctx.bookings.create(
            { phone: ctx.phone, customerName: input.customer_name, serviceId: input.service_id, date: input.date, time: input.time },
            ctx.now,
          ),
        };
      case "list_my_bookings":
        return { ok: true, data: ctx.bookings.listForPhone(ctx.phone) };
      case "cancel_booking":
        return { ok: true, data: ctx.bookings.cancel(input.booking_id, ctx.phone) };
    }
  } catch (err) {
    if (err instanceof BookingError) return { ok: false, data: err.message };
    throw err;
  }
}
