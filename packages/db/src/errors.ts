export interface PgErrorInfo {
  /** SQLSTATE, for example 23505 (unique violation) or 23503 (foreign key). */
  code: string;
  constraint?: string;
}

interface DriverError {
  code?: unknown;
  constraint?: unknown;
  constraint_name?: unknown;
  cause?: unknown;
}

/**
 * Extracts the Postgres error code and constraint from a thrown error.
 * Drizzle wraps driver errors in `cause`; postgres.js names the constraint
 * `constraint_name`, PGlite names it `constraint`.
 */
export function pgErrorInfo(err: unknown): PgErrorInfo | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const e = current as DriverError;
    if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) {
      const constraint = e.constraint ?? e.constraint_name;
      return { code: e.code, ...(typeof constraint === 'string' ? { constraint } : {}) };
    }
    current = e.cause;
  }
  return undefined;
}

export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';
