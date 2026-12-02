// Log estruturado (uma linha JSON por evento), com bigint serializado como string.
export type Log = {
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
};

export const json = (value: unknown): string =>
  JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v));

export function createLog(): Log {
  const write = (level: string, event: string, data?: Record<string, unknown>) =>
    process.stdout.write(json({ t: new Date().toISOString(), level, event, ...data }) + "\n");
  return {
    info: (e, d) => write("info", e, d),
    warn: (e, d) => write("warn", e, d),
    error: (e, d) => write("error", e, d),
  };
}
