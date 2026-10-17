/** The only database surface the rest of the app sees. Real Postgres in production, PGlite in tests. */
export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Run a script with several statements (used by migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  /** Runs fn inside BEGIN/COMMIT. If fn throws, everything is rolled back. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Join an existing transaction if given one, otherwise start a new one. */
export function withTx<T>(db: Db, q: Queryable | undefined, fn: (q: Queryable) => Promise<T>): Promise<T> {
  return q ? fn(q) : db.transaction(fn);
}

/** Postgres error code 23505 = unique constraint violated. */
export const isUniqueViolation = (err: unknown) => (err as { code?: string } | null)?.code === "23505";
