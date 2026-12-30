import "dotenv/config";
import { z } from "zod";

const LLM_PROVIDERS = ["anthropic", "gemini", "nvidia"] as const;
const DEVELOPMENT_WA_VERIFY_TOKEN = "dev-verify-token";
const MODEL_KEY_NAME = {
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GOOGLE_API_KEY",
  nvidia: "NVIDIA_API_KEY",
} as const;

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
  DATABASE_CA_CERT: z.string().optional(),
  LLM_PROVIDER: z.enum(LLM_PROVIDERS).default("anthropic"),
  LLM_MODEL: z.string().optional(), // overrides the provider's default model
  LLM_FALLBACK_MODEL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  GOOGLE_API_KEY: z.string().optional(),
  NVIDIA_API_KEY: z.string().optional(),
  WA_VERIFY_TOKEN: z.string().default(DEVELOPMENT_WA_VERIFY_TOKEN),
  WA_APP_SECRET: z.string().optional(),
  WA_ACCESS_TOKEN: z.string().optional(),
  WA_PHONE_NUMBER_ID: z.string().optional(),
});

// A line like ADMIN_API_KEY= in .env arrives as "" (empty text), not "missing".
// Treat blanks as unset so optional settings stay optional.
const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""));

export const config = schema.parse(env);

export function missingProductionVariables(
  environment: NodeJS.ProcessEnv,
  provider: (typeof LLM_PROVIDERS)[number],
): string[] {
  if (environment.NODE_ENV !== "production") return [];

  const required = ["WA_APP_SECRET", "WA_ACCESS_TOKEN", "WA_PHONE_NUMBER_ID", "ADMIN_API_KEY"] as const;
  const missing: string[] = required.filter((name) => !environment[name]?.trim());
  const verifyToken = environment.WA_VERIFY_TOKEN?.trim();
  if (!verifyToken || verifyToken === DEVELOPMENT_WA_VERIFY_TOKEN) missing.push("WA_VERIFY_TOKEN");

  const modelKey = MODEL_KEY_NAME[provider];
  if (!environment[modelKey]?.trim()) missing.push(modelKey);
  return missing;
}

export function assertProductionConfig(environment: NodeJS.ProcessEnv = process.env): void {
  const missing = missingProductionVariables(environment, config.LLM_PROVIDER);
  if (missing.length) {
    throw new Error(`Production configuration is missing or unsafe: ${missing.join(", ")}`);
  }
}
