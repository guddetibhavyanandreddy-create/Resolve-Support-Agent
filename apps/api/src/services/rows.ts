/** Postgres returns SQL NULL as null; our types use "missing" (undefined). */
export function clean<T>(row: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as T;
}

export const iso = (v: unknown): string | undefined => (v == null ? undefined : new Date(v as string | Date).toISOString());
