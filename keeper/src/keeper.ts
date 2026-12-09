// Keeper cycle: indexes events, reads the on-chain state of each open plan and
// calls what anyone is allowed to call (start_grace, execute, sweep, bump).
//
// Idempotency, in three layers:
//   1. The decision always uses the state read from the blockchain in this
//      cycle, never the database.
//   2. Each action has a key (plan, action, state marker) reserved in the
//      database before sending; a completed or in-flight action is not resent.
//   3. The contracts reject what does not apply (WrongState, TooEarly): a
//      duplicate send, e.g. from another keeper instance, changes nothing.
import { Artifacts } from "./artifacts.ts";
import { Chain, ContractError, u64 } from "./chain.ts";
import { Db } from "./db.ts";
import type { Log } from "./log.ts";
import { message, recipients, type Contacts, type Send } from "./notify.ts";

export const STATE_NAMES = ["Active", "Grace", "Executed", "Revoked"] as const;
export type StateName = (typeof STATE_NAMES)[number];

export type PlanStatus = { state: number; last_check_in: bigint; grace_started: bigint; confirmations: string[] };
export type PlanConfig = {
  asset: string;
  /** Contract enum as decoded from XDR: [variant, value?]. */
  destination: ["Trust", string] | ["Designated"] | ["Heirs", bigint];
  guardians: string[];
  threshold: number;
  inactivity_secs: bigint;
  grace_secs: bigint;
  claim_window_secs: bigint;
};
export type VaultState = { frozen: bigint; paid: bigint; released: boolean; released_at: bigint; swept: boolean };
export type Decision = {
  state: StateName;
  action?: "start_grace" | "execute";
  /** State value that identifies the occasion of the action (idempotency key). */
  marker?: string;
  /** Next instant (unix, s) at which something may change. */
  nextAt?: number;
  notify?: "owner_check_in_soon" | "guardians_confirm";
  reason: string;
};

/** Contracts: TooEarly (#305), ThresholdNotMet (#308) → re-evaluate later; WrongState (#304) → someone else already did it. */
const WAIT_CODES = new Set([305, 308]);
const DONE_CODES = new Set([304]);

/** Pure decision from the on-chain state. No network, testable. */
export function decide(status: PlanStatus, config: PlanConfig, now: number): Decision {
  const state = STATE_NAMES[status.state] ?? "Active";
  if (state === "Active") {
    const deadline = Number(status.last_check_in + config.inactivity_secs);
    if (now >= deadline) {
      return { state, action: "start_grace", marker: String(status.last_check_in), reason: "inactivity period elapsed" };
    }
    const warnFrom = deadline - Math.max(1, Math.floor(Number(config.inactivity_secs) / 10));
    return {
      state,
      nextAt: deadline,
      notify: now >= warnFrom ? "owner_check_in_soon" : undefined,
      reason: `awaiting check-in until ${deadline}`,
    };
  }
  if (state === "Grace") {
    const ends = Number(status.grace_started + config.grace_secs);
    const valid = status.confirmations.filter((g) => config.guardians.includes(g)).length;
    if (now >= ends && valid >= config.threshold) {
      return { state, action: "execute", marker: String(status.grace_started), reason: "grace period elapsed and threshold met" };
    }
    return {
      state,
      nextAt: now < ends ? ends : undefined,
      notify: valid < config.threshold ? "guardians_confirm" : undefined,
      reason: now < ends ? `grace period until ${ends}` : `awaiting guardians (${valid}/${config.threshold})`,
    };
  }
  return { state, reason: "plan closed" };
}

/**
 * Heir plans: once the claim window is over, is there a rest to send to the
 * estate? The contract also requires a designated estate account.
 */
export function sweepDue(config: PlanConfig, vault: VaultState, now: number): boolean {
  if (config.destination[0] !== "Heirs" || !vault.released || vault.swept) return false;
  return vault.paid < vault.frozen && now >= Number(vault.released_at + config.claim_window_secs);
}

export type KeeperOptions = {
  bumpIntervalSecs: number;
  startLedger?: number;
  seedPlans: number[];
  /** E-mail for the notices; without it they are only logged. */
  mail?: { send: Send; contacts: Contacts };
  /** Daily fee budget (stroops) for sponsored heir claims; omitted or 0 disables them. */
  sponsorDailyStroops?: number;
  /** Renew the verifier when its code or instance has fewer ledgers than this left (default 518,400 ≈ 30 days). */
  verifierMinTtlLedgers?: number;
  /** Renew the verifier up to this many ledgers from now (default 3,000,000 ≈ 173 days, under the network maximum). */
  verifierExtendToLedgers?: number;
};

export class Keeper {
  lastTick?: { at: string; ms: number; plans: number; ledger?: number };
  lastError?: { at: string; error: string };
  private running = false;

  readonly artifacts: Artifacts;
  readonly chain: Chain;
  readonly db: Db;
  private readonly log: Log;
  private readonly opts: KeeperOptions;

  /** Sends e-mail, when SMTP is configured. */
  get mailer(): Send | undefined { return this.opts.mail?.send; }

  /** Daily fee budget, in stroops, for sponsored heir claims. 0 (the default) switches the route off. */
  get sponsorDailyStroops(): bigint { return BigInt(this.opts.sponsorDailyStroops ?? 0); }

  constructor(artifacts: Artifacts, chain: Chain, db: Db, log: Log, opts: KeeperOptions) {
    this.artifacts = artifacts;
    this.chain = chain;
    this.db = db;
    this.log = log;
    this.opts = opts;
    for (const id of opts.seedPlans) db.addPlan(id);
  }

  async tick(): Promise<void> {
    if (this.running) return; // one cycle at a time
    this.running = true;
    const started = Date.now();
    try {
      this.artifacts.reload();
      const ledger = await this.index();
      await this.maintainVerifier(Math.floor(Date.now() / 1000));
      const plans = this.db.openPlans();
      for (const planId of plans) {
        try {
          await this.handlePlan(planId);
        } catch (err) {
          this.log.error("plan_failed", { plan_id: planId, error: String((err as any)?.message ?? err) });
        }
      }
      this.lastTick = { at: new Date().toISOString(), ms: Date.now() - started, plans: plans.length, ledger };
      this.lastError = undefined;
    } catch (err) {
      this.lastError = { at: new Date().toISOString(), error: String((err as any)?.message ?? err) };
      this.log.error("tick_failed", this.lastError);
    } finally {
      this.running = false;
    }
  }

  /** Reads new events from the three contracts and discovers created plans. */
  private async index(): Promise<number> {
    const c = this.artifacts.current;
    const ids = [c.registry.contractId, c.trigger.contractId, c.vault.contractId];
    const cursorKey = `cursor:${ids.join(",")}`;
    let cursor = this.db.get(cursorKey);
    let startLedger: number | undefined;
    if (!cursor) {
      const latest = await this.chain.latestLedger();
      startLedger = this.opts.startLedger ?? Math.max(1, latest - 100_000);
    }
    let latestLedger = 0;
    for (let page = 0; page < 20; page++) {
      const res = await this.chain.events(ids, cursor ? { cursor } : { startLedger });
      latestLedger = res.latestLedger;
      this.db.saveEvents(res.events, res.cursor, cursorKey);
      for (const e of res.events) this.log.info("event", { name: e.name, plan_id: e.planId, ledger: e.ledger });
      cursor = res.cursor;
      if (res.events.length < 200) break;
    }
    return latestLedger;
  }

  private async handlePlan(planId: number): Promise<void> {
    const c = this.artifacts.current;
    const [status, plan] = await Promise.all([
      this.chain.read<PlanStatus>(c.trigger.contractId, "state", [u64(planId)]),
      this.chain.read<{ owner: string; config: PlanConfig }>(c.registry.contractId, "get_plan", [u64(planId)]),
    ]);
    const now = Math.floor(Date.now() / 1000);
    const d = decide(status, plan.config, now);

    let closed = d.state === "Revoked";
    if (d.state === "Executed") {
      const vault = await this.chain.read<VaultState>(c.vault.contractId, "plan_state", [u64(planId)]);
      closed = vault.paid >= vault.frozen; // keep extending the TTL while there is something left to claim
      if (sweepDue(plan.config, vault, now)) {
        // Without a designated estate account the sweep would be rejected: wait.
        const estate = await this.chain.read(c.trigger.contractId, "estate_of", [u64(planId)]);
        if (estate) await this.act(planId, "sweep", String(vault.released_at), c.vault.contractId);
      }
    }
    this.db.setPlanState(planId, d.state, closed);

    if (d.notify) await this.notifyOnce(planId, d);
    if (d.action) await this.act(planId, d.action, d.marker!, c.trigger.contractId);
    if (!closed) await this.bump(planId, now);
  }

  /**
   * Notification once per occasion: a log line, and e-mail when configured.
   * Each recipient has its own key, so a failed send is retried next cycle
   * without mailing again those who already got it.
   */
  private async notifyOnce(planId: number, d: Decision): Promise<void> {
    const kind = d.notify!;
    const base = `${planId}:notify:${kind}:${d.nextAt ?? d.state}`;
    if (this.db.claimAction(base, planId, `notify:${kind}`)) {
      this.log.info("notify", { plan_id: planId, kind, reason: d.reason });
      this.db.finishAction(base, "done");
    }
    const mail = this.opts.mail;
    if (!mail) return;
    for (const [i, to] of recipients(mail.contacts, planId, kind).entries()) {
      const key = `${base}:mail:${i}`;
      if (!this.db.claimAction(key, planId, `mail:${kind}`)) continue;
      try {
        await mail.send({ to, ...message(kind, planId) });
        this.db.finishAction(key, "done");
        this.log.info("mail_sent", { plan_id: planId, kind, recipient: i });
      } catch (err) {
        this.db.finishAction(key, "failed", { error: String((err as any)?.message ?? err) });
        this.log.error("mail_failed", { plan_id: planId, kind, recipient: i, error: String((err as any)?.message ?? err) });
      }
    }
    // Contacts the owner and guardians confirmed themselves (notices.ts).
    const role = kind === "owner_check_in_soon" ? "owner" : "guardian";
    for (const c of this.db.verifiedContacts(planId).filter((x) => x.role === role)) {
      const key = `${base}:mail:own:${c.address}`;
      if (!this.db.claimAction(key, planId, `mail:${kind}`)) continue;
      try {
        await mail.send({ to: c.email, ...message(kind, planId) });
        this.db.finishAction(key, "done");
        this.log.info("mail_sent", { plan_id: planId, kind, recipient: "own" });
      } catch (err) {
        this.db.finishAction(key, "failed", { error: String((err as any)?.message ?? err) });
        this.log.error("mail_failed", { plan_id: planId, kind, recipient: "own", error: String((err as any)?.message ?? err) });
      }
    }
  }

  private async act(planId: number, action: "start_grace" | "execute" | "sweep", marker: string, contractId: string): Promise<void> {
    const key = `${planId}:${action}:${marker}`;
    if (!this.db.claimAction(key, planId, action)) {
      this.log.info("action_skipped_duplicate", { plan_id: planId, action, key });
      return;
    }
    try {
      const res = await this.chain.invoke(contractId, action, [u64(planId)]);
      this.db.finishAction(key, "done", { tx_hash: res.hash, fee: res.fee });
      this.log.info("action_done", { plan_id: planId, action, tx: res.hash, fee: res.fee });
    } catch (err) {
      if (err instanceof ContractError && DONE_CODES.has(err.code)) {
        this.db.finishAction(key, "skipped", { error: err.message });
        this.log.info("action_already_done", { plan_id: planId, action, code: err.code });
      } else if (err instanceof ContractError && WAIT_CODES.has(err.code)) {
        this.db.finishAction(key, "waiting", { error: err.message });
        this.log.info("action_not_yet", { plan_id: planId, action, code: err.code });
      } else {
        this.db.finishAction(key, "failed", { error: String((err as any)?.message ?? err) });
        this.log.error("action_failed", { plan_id: planId, action, error: String((err as any)?.message ?? err) });
      }
    }
  }

  /**
   * Extends the TTL of the three contracts for the plan, once per interval. The
   * bump is where the code and instance rent gets paid (docs/costs.md).
   */
  private async bump(planId: number, now: number): Promise<void> {
    const slot = Math.floor(now / this.opts.bumpIntervalSecs);
    const c = this.artifacts.current;
    // One key per contract: if the Trigger bump fails, the Registry one
    // (already done) is not resent in the next cycle.
    for (const [name, ref] of [["registry", c.registry], ["trigger", c.trigger], ["vault", c.vault]] as const) {
      const key = `${planId}:bump:${name}:${slot}`;
      if (!this.db.claimAction(key, planId, `bump:${name}`)) continue;
      try {
        const res = await this.chain.invoke(ref.contractId, "bump", [u64(planId)]);
        this.db.finishAction(key, "done", { tx_hash: res.hash, fee: res.fee });
        this.log.info("bump_done", { plan_id: planId, contract: name, tx: res.hash, fee: res.fee });
      } catch (err) {
        // Ledger failures here are contention with other writes to the same
        // contract (e.g. resource_limit_exceeded, an upgrade in progress): the
        // next cycle simulates again and retries.
        this.db.finishAction(key, "failed", { error: String((err as any)?.message ?? err) });
        this.log.error("bump_failed", { plan_id: planId, contract: name, error: String((err as any)?.message ?? err) });
      }
    }
  }

  /**
   * The verifier has no `bump`, so nothing else keeps it alive: after ~180 days without renewal its code or
   * instance is archived and every `claim_zk` fails until someone restores it. Once per bump interval this checks
   * the TTL and, when it is low, renews it with the native ExtendFootprintTtl operation. A contract that is
   * still comfortably live costs nothing but a read.
   */
  async maintainVerifier(now: number): Promise<void> {
    const verifier = this.artifacts.current.verifier;
    if (!verifier) return;
    const slot = Math.floor(now / this.opts.bumpIntervalSecs);
    const key = `verifier:ttl-check:${slot}`;
    if (!this.db.claimAction(key, 0, "verifier_ttl_check")) return;
    try {
      const latest = await this.chain.latestLedger();
      const liveUntil = await this.chain.contractLiveUntil(verifier.contractId);
      const min = this.opts.verifierMinTtlLedgers ?? 518_400;
      if (liveUntil - latest >= min) {
        this.db.finishAction(key, "done");
        return;
      }
      const res = await this.chain.extendContract(verifier.contractId, this.opts.verifierExtendToLedgers ?? 3_000_000);
      this.db.finishAction(key, "done", { tx_hash: res.hash, fee: res.fee });
      this.log.info("verifier_extended", { contract: verifier.contractId, left_ledgers: liveUntil - latest, tx: res.hash, fee: res.fee });
    } catch (err) {
      this.db.finishAction(key, "failed", { error: String((err as any)?.message ?? err) });
      this.log.error("verifier_extend_failed", { contract: verifier.contractId, error: String((err as any)?.message ?? err) });
    }
  }
}
