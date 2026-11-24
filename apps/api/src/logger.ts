import pino from "pino";
import { config } from "./config.js";

export const logger = pino({ level: config.LOG_LEVEL });
/** Show only the last 4 digits of a phone number in logs. */
export function maskPhone(phone: string): string {
  return phone.length > 4 ? "*".repeat(phone.length - 4) + phone.slice(-4) : "****";
}