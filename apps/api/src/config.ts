import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().default(3000),
  LOG_LEVEL: z.string().default("info"),
  BUSINESS_TZ: z.string().default("Asia/Kolkata"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-5-5"),
  WA_VERIFY_TOKEN: z.string().default("dev-verify-token"),
  WA_APP_SECRET: z.string().optional(),
  WA_ACCESS_TOKEN: z.string().optional(),
  WA_PHONE_NUMBER_ID: z.string().optional(),
});

export const config = schema.parse(process.env);
