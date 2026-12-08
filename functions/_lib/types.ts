export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}

export interface Env {
  DB?: D1Database;
  JWT_SECRET?: string;
  ENCRYPTION_MASTER_KEY?: string;
  BINANCE_PROXY_URL?: string;
}

export interface EventContext<E = Env> {
  request: Request;
  env: E;
  params: { path?: string | string[] };
  waitUntil(promise: Promise<unknown>): void;
}
