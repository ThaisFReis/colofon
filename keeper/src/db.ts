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
      CREATE TABLE IF NOT EXISTS sponsor_requests (
        at INTEGER NOT NULL, ip_hash TEXT NOT NULL, plan_id INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS sponsor_requests_at ON sponsor_requests(at);
      CREATE TABLE IF NOT EXISTS contacts (
        plan_id INTEGER NOT NULL, address TEXT NOT NULL, role TEXT NOT NULL, email TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0, code_hash TEXT, code_expires INTEGER NOT NULL DEFAULT 0,
        tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (plan_id, address));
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

  hasPlan(planId: number): boolean {
    return this.db.prepare("SELECT 1 FROM plans WHERE plan_id = ?").get(planId) !== undefined;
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

  // Notice contacts (see notices.ts). E-mail addresses never leave this class except for sending.
  putContact(planId: number, role: string, address: string, email: string, codeHash: string, expires: number): void {
    this.db.prepare(`INSERT INTO contacts(plan_id, address, role, email, verified, code_hash, code_expires, tries) VALUES(?,?,?,?,0,?,?,0)
      ON CONFLICT(plan_id, address) DO UPDATE SET role = excluded.role, email = excluded.email, verified = 0,
      code_hash = excluded.code_hash, code_expires = excluded.code_expires, tries = 0`).run(planId, address, role, email, codeHash, expires);
  }
  contact(planId: number, address: string): { code_hash: string | null; code_expires: number; tries: number } | undefined {
    return this.db.prepare("SELECT code_hash, code_expires, tries FROM contacts WHERE plan_id = ? AND address = ?").get(planId, address) as any;
  }
  countTry(planId: number, address: string): void {
    this.db.prepare("UPDATE contacts SET tries = tries + 1 WHERE plan_id = ? AND address = ?").run(planId, address);
  }
  verifyContact(planId: number, address: string): void {
    this.db.prepare("UPDATE contacts SET verified = 1, code_hash = NULL, tries = 0 WHERE plan_id = ? AND address = ?").run(planId, address);
  }
  verifiedContacts(planId: number): { role: "owner" | "guardian"; address: string; email: string }[] {
    return this.db.prepare("SELECT role, address, email FROM contacts WHERE plan_id = ? AND verified = 1 ORDER BY role, address").all(planId) as any[];
  }
  /** Public view: who has a confirmed contact, never the address. */
  contactStatus(planId: number): { role: string; address: string; verified: boolean }[] {
    return (this.db.prepare("SELECT role, address, verified FROM contacts WHERE plan_id = ? ORDER BY role, address").all(planId) as any[]).map((r) => ({ role: r.role, address: r.address, verified: !!r.verified }));
  }
  countActions(prefix: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM actions WHERE key LIKE ? ESCAPE '\\'").get(prefix.replace(/[%_\\]/g, "\\$&") + ":%") as any).n;
  }
  logAction(key: string, planId: number, action: string): void {
    this.db.prepare("INSERT OR IGNORE INTO actions(key, plan_id, action, status, attempts, updated_at) VALUES(?,?,?,'done',1,?)").run(key, planId, action, new Date().toISOString());
  }

  // Sponsored claims (see sponsor.ts): request log for rate limits, and a daily fee budget kept in kv.
  logSponsorRequest(at: number, ipHash: string, planId: number): void {
    this.db.prepare("DELETE FROM sponsor_requests WHERE at < ?").run(at - 86_400);
    this.db.prepare("INSERT INTO sponsor_requests(at, ip_hash, plan_id) VALUES(?,?,?)").run(at, ipHash, planId);
  }
  countSponsorRequests(by: "ip_hash" | "plan_id", value: string | number, since: number): number {
    const col = by === "ip_hash" ? "ip_hash" : "plan_id";
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM sponsor_requests WHERE ${col} = ? AND at >= ?`).get(value, since) as any).n;
  }
  sponsorSpent(day: string): bigint {
    return BigInt(this.get(`sponsor:spent:${day}`) ?? "0");
  }
  setSponsorSpent(day: string, stroops: bigint): void {
    this.set(`sponsor:spent:${day}`, (stroops < 0n ? 0n : stroops).toString());
  }

  recentActions(limit = 50): ActionRow[] {
    return this.db.prepare("SELECT * FROM actions ORDER BY updated_at DESC LIMIT ?").all(limit) as ActionRow[];
  }
}
