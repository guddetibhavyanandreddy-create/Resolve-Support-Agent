import pino from "pino";
import { config } from "./config.js";

export const logger = pino({ level: config.LOG_LEVEL });
/** Show only the last 4 digits of a phone number in logs. */
export function maskPhone(phone: string): string {
  return phone.length > 4 ? "*".repeat(phone.length - 4) + phone.slice(-4) : "****";
}

export function safeErrorFields(error: unknown): { errorType: string; status?: number } {
  const value = typeof error === "object" && error !== null ? error as {
    name?: unknown;
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown };
    code?: unknown;
  } : undefined;
  const status = typeof value?.status === "number"
    ? value.status
    : typeof value?.statusCode === "number"
      ? value.statusCode
      : typeof value?.response?.status === "number"
        ? value.response.status
        : undefined;
  const code = typeof value?.code === "string" ? value.code : "";
  const isTimeout = value?.name === "TimeoutError" || value?.name === "AbortError" || code === "ETIMEDOUT" || code === "ECONNABORTED";
  const errorType = status === 429
    ? "rate_limit"
    : status === 503
      ? "service_unavailable"
      : isTimeout
        ? "timeout"
        : "operation_error";
  return { errorType, ...(status === undefined ? {} : { status }) };
}