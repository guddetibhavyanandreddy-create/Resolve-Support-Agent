import pg from "pg";
import type { Db, Queryable } from "./client.js";

export interface PgDb extends Db {
  pool: pg.Pool;
}

export function postgresSslOptions(ssl = true, caCert?: string): pg.PoolConfig["ssl"] {
  const ca = caCert?.replace(/\\n/g, "\n").trim();
  if (ca) return { ca, rejectUnauthorized: true };
  return ssl ? { rejectUnauthorized: false } : undefined;
}

/** Production database: a connection pool to Postgres (Supabase). */
export function createPgDb(connectionString: string, ssl = true, caCert?: string): PgDb {
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 2000,
    statement_timeout: 2000,
    ssl: postgresSslOptions(ssl, caCert),
  });
  pool.on("error", () => console.error("Postgres pool error"));

  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    query: async (sql, params) => ({ rows: (await c.query(sql, params as unknown[])).rows }),
    exec: async (sql) => void (await c.query(sql)),
  });

  return {
    pool,
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(wrap(client));
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
