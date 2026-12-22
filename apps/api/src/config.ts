import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().default(3000),
  LOG_LEVEL: z.string().default("info"),
  BUSINESS_TZ: z.string().default("Asia/Kolkata"),
  COMPANY_NAME: z.string().default("Nimbus Store"),
  DEMO_MODE: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  AUTO_REFUND_LIMIT_INR: z.coerce.number().default(3000),
  DASHBOARD_ORIGIN: z.string().optional(), // e.g. https://console.example.com (comma-separated for several)
  ADMIN_API_KEY: z.string().min(16).optional(),
  DATABASE_URL: z.string().optional(),
  DATABASE_SSL: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  LLM_PROVIDER: z.enum(["anthropic", "gemini", "nvidia"]).default("anthropic"),
  LLM_MODEL: z.string().optional(), // overrides the provider's default model
  LLM_FALLBACK_MODEL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  GOOGLE_API_KEY: z.string().optional(),
  NVIDIA_API_KEY: z.string().optional(),
  WA_VERIFY_TOKEN: z.string().default("dev-verify-token"),
  WA_APP_SECRET: z.string().optional(),
  WA_ACCESS_TOKEN: z.string().optional(),
  WA_PHONE_NUMBER_ID: z.string().optional(),
});

// A line like ADMIN_API_KEY= in .env arrives as "" (empty text), not "missing".
// Treat blanks as unset so optional settings stay optional.
const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""));

export const config = schema.parse(env);
