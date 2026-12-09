// "My account": the connected wallet and the plans where it has a role. Pure helpers, no network.
export type PlanRow = { plan_id: number; owner: string; closed: number };
export type PlanDetail = {
  plan_id: number; owner: string;
  config: { guardians: string[]; threshold: number; inactivity_secs: string; grace_secs: string };
  status: { state: number; last_check_in: string; grace_started: string; confirmations: string[] };
};
export type Role = 'owner' | 'guardian';
export type Entry = { id: number; role: Role; wallet?: string; state: number; deadline: number | null; action: 'check_in_soon' | 'grace' | 'confirm' | null; confirmed: number; threshold: number };

export const MAX_DETAILS = 40;
export const SOON_SECS = 14 * 86400;

/** Open plans worth reading in detail: the wallet's own, then the others (to find where it is a guardian). */
export function candidates(rows: PlanRow[], wallet: string, max = MAX_DETAILS): number[] {
  const mine = rows.filter((r) => r.owner === wallet).map((r) => r.plan_id);
  const others = rows.filter((r) => r.owner !== wallet && !r.closed).map((r) => r.plan_id).reverse();
  return [...mine, ...others].slice(0, max);
}

/** Keep successful reads and flag gaps, including a bounded search. */
export async function readDetails(ids: number[], limit: number, read: (id: number) => Promise<PlanDetail>) {
  const results = await Promise.allSettled(ids.slice(0, limit).map(read));
  const details = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  return { details, partial: details.length < ids.length };
}

export function entriesFor(details: PlanDetail[], wallet: string, now: number): Entry[] {
  const out: Entry[] = [];
  for (const d of details) {
    const s = d.status, c = d.config;
    const roles: Role[] = [];
    if (d.owner === wallet) roles.push('owner');
    if (c.guardians.includes(wallet)) roles.push('guardian');
    for (const role of roles) {
      const inactivityEnds = Number(s.last_check_in) + Number(c.inactivity_secs);
      const graceEnds = Number(s.grace_started) + Number(c.grace_secs);
      const deadline = s.state === 0 ? inactivityEnds : s.state === 1 ? graceEnds : null;
      const confirmed = s.confirmations.filter((g) => c.guardians.includes(g)).length;
      let action: Entry['action'] = null;
      if (role === 'owner') action = s.state === 1 ? 'grace' : s.state === 0 && inactivityEnds - now <= SOON_SECS ? 'check_in_soon' : null;
      else if (s.state === 1 && !s.confirmations.includes(wallet)) action = 'confirm';
      out.push({ id: d.plan_id, role, wallet, state: s.state, deadline, action, confirmed, threshold: c.threshold });
    }
  }
  return out.sort((a, b) => Number(!!b.action) - Number(!!a.action) || b.id - a.id);
}

/** Plans an heir added by hand, kept only in this browser, per wallet. */
const key = (wallet: string) => `colofon:heir-plans:${wallet}`;
export function heirPlans(store: Pick<Storage, 'getItem'>, wallet: string): string[] {
  try { const v = JSON.parse(store.getItem(key(wallet)) || '[]'); return Array.isArray(v) ? v.filter((x) => /^[1-9]\d{0,17}$/.test(String(x))).map(String) : []; } catch { return []; }
}
export function addHeirPlan(store: Pick<Storage, 'getItem' | 'setItem'>, wallet: string, id: string): string[] {
  const next = [...new Set([...heirPlans(store, wallet), id])];
  store.setItem(key(wallet), JSON.stringify(next)); return next;
}
export function removeHeirPlan(store: Pick<Storage, 'getItem' | 'setItem'>, wallet: string, id: string): string[] {
  const next = heirPlans(store, wallet).filter((x) => x !== id);
  store.setItem(key(wallet), JSON.stringify(next)); return next;
}

/**
 * Last plan id, found by probing the chain: ids are sequential from 1, so `exists` is true up to the last one.
 * Used when the keeper (which indexes the plans) is down. Returns 0 when there is no plan.
 */
export async function findLastId(exists: (id: number) => Promise<boolean>, limit = 1 << 20): Promise<number> {
  if (!(await exists(1))) return 0;
  let low = 1, high = 2;
  while (high <= limit && (await exists(high))) { low = high; high *= 2; }
  while (high - low > 1) { const mid = (low + high) >> 1; if (await exists(mid)) low = mid; else high = mid; }
  return low;
}

/** A plan read straight from the chain, in the keeper's JSON shape. */
export function toDetail(id: number, plan: { owner: string; config: { guardians: string[]; threshold: number; inactivity_secs: bigint; grace_secs: bigint } },
  status: { state: number; last_check_in: bigint; grace_started: bigint; confirmations: string[] }): PlanDetail {
  return {
    plan_id: id, owner: plan.owner,
    config: { guardians: plan.config.guardians, threshold: plan.config.threshold, inactivity_secs: String(plan.config.inactivity_secs), grace_secs: String(plan.config.grace_secs) },
    status: { state: status.state, last_check_in: String(status.last_check_in), grace_started: String(status.grace_started), confirmations: status.confirmations },
  };
}

export type Group = { id: number; roles: Role[]; wallets: string[]; state: number; deadline: number | null; action: Entry['action']; ownerWallet?: string; guardianPending?: boolean; ownerAction: Entry['action']; confirmed: number; threshold: number };
/** One card per plan: the wallet may be owner and guardian of the same plan. */
export function groupEntries(entries: Entry[]): Group[] {
  const by = new Map<number, Group>();
  for (const e of entries) {
    const g = by.get(e.id) ?? { id: e.id, roles: [], wallets: [], state: e.state, deadline: e.deadline, action: null, ownerAction: null, confirmed: e.confirmed, threshold: e.threshold };
    if (!g.roles.includes(e.role)) g.roles.push(e.role);
    if (e.wallet && !g.wallets.includes(e.wallet)) g.wallets.push(e.wallet);
    if (e.role === 'owner') { g.ownerAction = e.action; g.ownerWallet = e.wallet; }
    if (e.action === 'confirm') g.guardianPending = true;
    g.action = g.action ?? e.action;
    by.set(e.id, g);
  }
  return [...by.values()].sort((a, b) => Number(!!b.action) - Number(!!a.action) || b.id - a.id);
}
