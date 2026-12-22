import { PGlite } from "@electric-sql/pglite";
import type { Db, Queryable } from "../../src/db/client.js";
import { runMigrations } from "../../src/db/migrate.js";

const dedicatedTestDatabases = new WeakSet<Db>();

/** Adapts PGlite (a real Postgres engine that runs in-process) to our Db interface. */
function wrap(q: { query: PGlite["query"]; exec: PGlite["exec"] }): Queryable {
  return {
    query: async (sql, params) => ({ rows: (await q.query(sql, params as any[])).rows as any[] }),
    exec: async (sql) => void (await q.exec(sql)),
  };
}

export async function createTestDb(): Promise<Db> {
  const pg = new PGlite();
  const db: Db = {
    ...wrap(pg),
    transaction: (fn) => pg.transaction((tx) => fn(wrap(tx as any))),
    close: () => pg.close(),
  };
  await runMigrations(db);
  dedicatedTestDatabases.add(db);
  return db;
}

/** Empty every table and restart the id counters, so each test starts clean. */
export async function resetDb(db: Db): Promise<void> {
  if (!dedicatedTestDatabases.has(db)) {
    throw new Error("Refusing to reset a database not created by createTestDb()");
  }
  await db.exec(`
    TRUNCATE orders, order_items, tickets, ticket_events, refunds, demo_seeded, conversation_messages, conversations RESTART IDENTITY CASCADE;
    ALTER SEQUENCE order_seq RESTART WITH 1001;
    ALTER SEQUENCE ticket_seq RESTART WITH 1;
    ALTER SEQUENCE refund_seq RESTART WITH 1;
    ALTER SEQUENCE conversation_seq RESTART WITH 1;
  `);
}
