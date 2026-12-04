// Keeper local state (Node's built-in SQLite). The source of truth is always
// the blockchain: this database only keeps the indexer cursor, the events
// already read and the action log, which prevents sending the same action twice.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { json } from "./log.ts";
import type { ChainEvent } from "./chain.ts";

export type ActionStatus = "pending" | "done" | "skipped" | "waiting" | "failed";
export type ActionRow = {
  key: string;
  plan_id: number;
  action: string;
  status: ActionStatus;
  tx_hash: string | null;
  fee: string | null;
  attempts: number;
  last_error: string | null;
  updated_at: string;
};

export class Db {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS plans (
        plan_id INTEGER PRIMARY KEY, owner TEXT, created_ledger INTEGER,
        last_state TEXT, closed INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, ledger INTEGER, contract_id TEXT, name TEXT, plan_id INTEGER, data TEXT);
      CREATE INDEX IF NOT EXISTS events_plan ON events(plan_id);
      CREATE TABLE IF NOT EXISTS actions (
        key TEXT PRIMARY KEY, plan_id INTEGER, action TEXT, status TEXT, tx_hash TEXT, fee TEXT,
        attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, updated_at TEXT);
    `);
    // Backward-compatible migration: historical rows keep null metadata.
    const columns = new Set((this.db.prepare("PRAGMA table_info(events)").all() as any[]).map(r => r.name));
    if (!columns.has("tx_hash")) this.db.exec("ALTER TABLE events ADD COLUMN tx_hash TEXT");
    if (!columns.has("closed_at")) this.db.exec("ALTER TABLE events ADD COLUMN closed_at TEXT");
  }

  get(key: string): string | undefined {
    return (this.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as any)?.value;
  }

  set(key: string, value: string): void {
    this.db.prepare("INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  /** Writes events and the cursor in the same transaction: reprocessing is harmless (unique id). */
  saveEvents(events: ChainEvent[], cursor: string, cursorKey: string): void {
    this.db.exec("BEGIN");
    try {
      const ins = this.db.prepare("INSERT OR IGNORE INTO events(id, ledger, contract_id, name, plan_id, data, tx_hash, closed_at) VALUES(?,?,?,?,?,?,?,?)");
      for (const e of events) {
        ins.run(e.id, e.ledger, e.contractId, e.name, e.planId === null ? null : Number(e.planId), json(e.data), e.txHash ?? null, e.closedAt ?? null);
        if (e.name === "plan_created" && e.planId !== null) {
          this.db
            .prepare("INSERT OR IGNORE INTO plans(plan_id, owner, created_ledger, updated_at) VALUES(?,?,?,?)")
            .run(Number(e.planId), String((e.data as any)?.owner ?? ""), e.ledger, new Date().toISOString());
        }
      }
      this.set(cursorKey, cursor);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  openPlans(): number[] {
    return (this.db.prepare("SELECT plan_id FROM plans WHERE closed = 0 ORDER BY plan_id").all() as any[]).map((r) => r.plan_id);
  }

  allPlans(): any[] {
    return this.db.prepare("SELECT * FROM plans ORDER BY plan_id").all();
  }

  addPlan(planId: number): void {
    this.db.prepare("INSERT OR IGNORE INTO plans(plan_id, updated_at) VALUES(?, ?)").run(planId, new Date().toISOString());
  }

  setPlanState(planId: number, state: string, closed: boolean): void {
    this.db
      .prepare("UPDATE plans SET last_state = ?, closed = ?, updated_at = ? WHERE plan_id = ?")
      .run(state, closed ? 1 : 0, new Date().toISOString(), planId);
  }

  planEvents(planId: number): any[] {
    return this.db.prepare("SELECT * FROM events WHERE plan_id = ? ORDER BY ledger, id").all(planId);
  }

  action(key: string): ActionRow | undefined {
    return this.db.prepare("SELECT * FROM actions WHERE key = ?").get(key) as ActionRow | undefined;
  }

  /**
   * Reserves an action. Returns false if it is already completed or in flight:
   * this is what stops the keeper (or two instances of it) from sending twice.
   */
  claimAction(key: string, planId: number, action: string, inFlightMs = 120_000): boolean {
    const now = new Date();
    const row = this.action(key);
    if (row?.status === "done" || row?.status === "skipped") return false;
    if (row?.status === "pending" && now.getTime() - Date.parse(row.updated_at) < inFlightMs) return false;
    this.db
      .prepare(`INSERT INTO actions(key, plan_id, action, status, attempts, updated_at) VALUES(?,?,?,'pending',1,?)
                ON CONFLICT(key) DO UPDATE SET status='pending', attempts = attempts + 1, updated_at = excluded.updated_at`)
      .run(key, planId, action, now.toISOString());
    return true;
  }

  finishAction(key: string, status: ActionStatus, extra: { tx_hash?: string; fee?: string; error?: string } = {}): void {
    this.db
      .prepare("UPDATE actions SET status = ?, tx_hash = COALESCE(?, tx_hash), fee = COALESCE(?, fee), last_error = ?, updated_at = ? WHERE key = ?")
      .run(status, extra.tx_hash ?? null, extra.fee ?? null, extra.error ?? null, new Date().toISOString(), key);
  }

  recentActions(limit = 50): ActionRow[] {
    return this.db.prepare("SELECT * FROM actions ORDER BY updated_at DESC LIMIT ?").all(limit) as ActionRow[];
  }
}
