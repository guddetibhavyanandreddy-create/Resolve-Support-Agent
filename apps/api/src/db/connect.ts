import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { config } from "../config.js";
import { createPgDb, type PgDb } from "./pgDb.js";

export function connectDb(): PgDb {
  if (!config.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set. Copy your Supabase Session pooler connection string into apps/api/.env");
  }
  return createPgDb(config.DATABASE_URL, config.DATABASE_SSL, config.DATABASE_CA_CERT);
}

/** LangGraph's conversation memory, stored in its own schema so Supabase's public API never sees it. */
export async function createCheckpointer(db: PgDb): Promise<PostgresSaver> {
  const saver = new PostgresSaver(db.pool, undefined, { schema: "langgraph" });
  await saver.setup();
  return saver;
}
