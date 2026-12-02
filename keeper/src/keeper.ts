// Ciclo do keeper: indexa eventos, lê o estado on-chain de cada plano aberto e
// chama o que qualquer pessoa pode chamar (start_grace, execute, bump).
//
// Idempotência, em três camadas:
//   1. A decisão usa sempre o estado lido da blockchain no ciclo, nunca o banco.
//   2. Cada ação tem uma chave (plano, ação, marcador do estado) reservada no
//      banco antes do envio; uma ação concluída ou em voo não é reenviada.
//   3. Os contratos recusam o que não cabe (WrongState, TooEarly): um envio
//      duplicado, por exemplo de outra instância do keeper, não muda nada.
import { Artifacts } from "./artifacts.ts";
import { Chain, ContractError, u64 } from "./chain.ts";
import { Db } from "./db.ts";
import type { Log } from "./log.ts";

export const STATE_NAMES = ["Active", "Grace", "Executed", "Revoked"] as const;
export type StateName = (typeof STATE_NAMES)[number];

export type PlanStatus = { state: number; last_check_in: bigint; grace_started: bigint; confirmations: string[] };
export type PlanConfig = {
  asset: string;
  estate: string | null;
  guardians: string[];
  threshold: number;
  inactivity_secs: bigint;
  grace_secs: bigint;
};
export type Decision = {
  state: StateName;
  action?: "start_grace" | "execute";
  /** Valor do estado que identifica a ocasião da ação (chave de idempotência). */
  marker?: string;
  /** Próximo instante (unix, s) em que algo pode mudar. */
  nextAt?: number;
  notify?: "owner_check_in_soon" | "guardians_confirm";
  reason: string;
};

/** Contratos: TooEarly (#305), ThresholdNotMet (#308) → reavaliar depois; WrongState (#304) → outro já fez. */
const WAIT_CODES = new Set([305, 308]);
const DONE_CODES = new Set([304]);

/** Decisão pura a partir do estado on-chain. Sem rede, testável. */
export function decide(status: PlanStatus, config: PlanConfig, now: number): Decision {
  const state = STATE_NAMES[status.state] ?? "Active";
  if (state === "Active") {
    const deadline = Number(status.last_check_in + config.inactivity_secs);
    if (now >= deadline) {
      return { state, action: "start_grace", marker: String(status.last_check_in), reason: "inatividade vencida" };
    }
    const warnFrom = deadline - Math.max(1, Math.floor(Number(config.inactivity_secs) / 10));
    return {
      state,
      nextAt: deadline,
      notify: now >= warnFrom ? "owner_check_in_soon" : undefined,
      reason: `aguardando check-in até ${deadline}`,
    };
  }
  if (state === "Grace") {
    const ends = Number(status.grace_started + config.grace_secs);
    const valid = status.confirmations.filter((g) => config.guardians.includes(g)).length;
    if (now >= ends && valid >= config.threshold) {
      return { state, action: "execute", marker: String(status.grace_started), reason: "carência vencida e maioria atingida" };
    }
    return {
      state,
      nextAt: now < ends ? ends : undefined,
      notify: valid < config.threshold ? "guardians_confirm" : undefined,
      reason: now < ends ? `carência até ${ends}` : `aguardando guardiões (${valid}/${config.threshold})`,
    };
  }
  return { state, reason: "plano encerrado" };
}

export type KeeperOptions = { bumpIntervalSecs: number; startLedger?: number; seedPlans: number[] };

export class Keeper {
  lastTick?: { at: string; ms: number; plans: number; ledger?: number };
  lastError?: { at: string; error: string };
  private running = false;

  readonly artifacts: Artifacts;
  readonly chain: Chain;
  readonly db: Db;
  private readonly log: Log;
  private readonly opts: KeeperOptions;

  constructor(artifacts: Artifacts, chain: Chain, db: Db, log: Log, opts: KeeperOptions) {
    this.artifacts = artifacts;
    this.chain = chain;
    this.db = db;
    this.log = log;
    this.opts = opts;
    for (const id of opts.seedPlans) db.addPlan(id);
  }

  async tick(): Promise<void> {
    if (this.running) return; // um ciclo por vez
    this.running = true;
    const started = Date.now();
    try {
      this.artifacts.reload();
      const ledger = await this.index();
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

  /** Lê eventos novos dos três contratos e descobre planos criados. */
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
      const vault = await this.chain.read<{ frozen: bigint; paid: bigint }>(c.vault.contractId, "plan_state", [u64(planId)]);
      closed = vault.paid >= vault.frozen; // segue renovando o TTL enquanto houver o que reclamar
    }
    this.db.setPlanState(planId, d.state, closed);

    if (d.notify) this.notifyOnce(planId, d);
    if (d.action) await this.act(planId, d.action, d.marker!, c.trigger.contractId);
    if (!closed) await this.bump(planId, now);
  }

  /** Notificação (aqui, log estruturado) uma vez por ocasião. */
  private notifyOnce(planId: number, d: Decision): void {
    const key = `${planId}:notify:${d.notify}:${d.nextAt ?? d.state}`;
    if (!this.db.claimAction(key, planId, `notify:${d.notify}`)) return;
    this.log.info("notify", { plan_id: planId, kind: d.notify, reason: d.reason });
    this.db.finishAction(key, "done");
  }

  private async act(planId: number, action: "start_grace" | "execute", marker: string, triggerId: string): Promise<void> {
    const key = `${planId}:${action}:${marker}`;
    if (!this.db.claimAction(key, planId, action)) {
      this.log.info("action_skipped_duplicate", { plan_id: planId, action, key });
      return;
    }
    try {
      const res = await this.chain.invoke(triggerId, action, [u64(planId)]);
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
   * Renova o TTL dos três contratos para o plano, uma vez por intervalo. É no
   * bump que o aluguel do código e da instância é pago (docs/costs.md).
   */
  private async bump(planId: number, now: number): Promise<void> {
    const slot = Math.floor(now / this.opts.bumpIntervalSecs);
    const c = this.artifacts.current;
    // Uma chave por contrato: se o bump do Gatilho falhar, o do Registro (já
    // feito) não é reenviado no próximo ciclo.
    for (const [name, ref] of [["registry", c.registry], ["trigger", c.trigger], ["vault", c.vault]] as const) {
      const key = `${planId}:bump:${name}:${slot}`;
      if (!this.db.claimAction(key, planId, `bump:${name}`)) continue;
      try {
        const res = await this.chain.invoke(ref.contractId, "bump", [u64(planId)]);
        this.db.finishAction(key, "done", { tx_hash: res.hash, fee: res.fee });
        this.log.info("bump_done", { plan_id: planId, contract: name, tx: res.hash, fee: res.fee });
      } catch (err) {
        // Falhas no ledger aqui são disputas com outras escritas no mesmo
        // contrato (ex.: resource_limit_exceeded, upgrade em curso): o próximo
        // ciclo simula de novo e tenta outra vez.
        this.db.finishAction(key, "failed", { error: String((err as any)?.message ?? err) });
        this.log.error("bump_failed", { plan_id: planId, contract: name, error: String((err as any)?.message ?? err) });
      }
    }
  }
}
