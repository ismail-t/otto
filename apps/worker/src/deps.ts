import type { Ai } from '@otto/ai';
import type { Database } from '@otto/db';
import type { Storage } from '@otto/storage';
import type { LinearDeps } from './linear';

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

/** Structured JSON logs. IDs, counts and codes only: never report content. */
export const consoleLogger: Logger = {
  info: (message, fields) => console.info(JSON.stringify({ level: 'info', message, ...fields })),
  warn: (message, fields) => console.warn(JSON.stringify({ level: 'warn', message, ...fields })),
  error: (message, fields) => console.error(JSON.stringify({ level: 'error', message, ...fields })),
};

export interface WorkerDeps {
  db: Database;
  storage: Storage;
  ai: Ai;
  logger: Logger;
  now?: () => Date;
  fetch?: typeof fetch;
  /** Undefined until the Linear OAuth app is set up (LINEAR_CLIENT_ID and _SECRET). */
  linear?: LinearDeps;
}

/**
 * A durable step. Inngest runs each named step once and remembers its
 * result across retries; tests run them inline. Step results must hold only
 * IDs, scores and codes: Inngest stores them outside the EU.
 */
export interface Step {
  run<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

export const inlineStep: Step = { run: (_name, fn) => fn() };
