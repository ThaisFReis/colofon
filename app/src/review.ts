// Pre-signature review (idea adopted from Nido's sign page): before any wallet prompt, list every contract
// call the transaction will authorize, including the token transfer a deposit performs inside the vault,
// and refuse a call whose target is not one of Colofon's contracts or the plan's asset.
// Pure (no DOM, no network), so it can be unit tested.
import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';
import { money } from './domain.ts';
import { L } from './i18n.ts';

export type ReviewCall = { contract: string; contractName: string; fn: string; lines: string[] };
export type Review = { calls: ReviewCall[]; problems: string[]; ok: boolean };
export type ReviewInput = {
  contract: string; method: string; args: xdr.ScVal[];
  /** Contract IDs of Colofon (artifacts table): registry, trigger, vault, verifier. */
  contracts: Record<string, { contractId: string }>;
  /** The plan's asset (SAC), when known. A deposit needs it to review the transfer it performs. */
  asset?: { contractId: string; symbol: string; decimals: number };
};

const PARAMS: Record<string, string[]> = {
  create_plan: ['owner', 'config'], update_plan: ['plan_id', 'config'],
  check_in: ['plan_id'], start_grace: ['plan_id'], execute: ['plan_id'], revoke: ['plan_id'],
  confirm_death: ['plan_id', 'guardian'], contest_estate: ['plan_id', 'guardian'],
  propose_estate: ['plan_id', 'guardian', 'account', 'doc_hash'], approve_estate: ['plan_id', 'guardian', 'account', 'doc_hash'],
  deposit: ['plan_id', 'from', 'amount'], withdraw: ['plan_id', 'amount'],
  claim_estate: ['plan_id'], sweep: ['plan_id'], claim_zk: ['plan_id', 'recipient', 'bps', 'nullifier', 'proof'],
};
const AMOUNTS = new Set(['amount']);
const short = (s: string) => s.length > 14 ? `${s.slice(0, 6)}…${s.slice(-6)}` : s;
const hex = (b: Uint8Array) => Array.from(b, n => n.toString(16).padStart(2, '0')).join('');

/** A plain-language rendering of one argument. Long values are shortened; proofs are never printed in full. */
export function describeArg(name: string, v: unknown, asset?: ReviewInput['asset']): string {
  if (typeof v === 'bigint' && AMOUNTS.has(name)) return asset ? `${money(v, asset.decimals)} ${asset.symbol}` : `${v} (${L('unidades mínimas', 'base units')})`;
  if (name === 'bps' && typeof v === 'number') return `${v / 100}%`;
  if (typeof v === 'bigint' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return short(v);
  if (v instanceof Uint8Array) return v.length <= 32 ? hex(v) : `${v.length} bytes`;
  if (Array.isArray(v)) return `${v.length} ${L('itens', 'items')}`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('asset' in o && 'guardians' in o) return L(`ativo ${short(String(o.asset))}, ${(o.guardians as unknown[]).length} guardiões, quórum ${o.threshold}`, `asset ${short(String(o.asset))}, ${(o.guardians as unknown[]).length} guardians, quorum ${o.threshold}`);
    return L('dados estruturados', 'structured data');
  }
  return '—';
}

export function reviewCall(input: ReviewInput): Review {
  const { contract, method, args, contracts, asset } = input;
  const names = new Map<string, string>(Object.entries(contracts).map(([name, c]) => [c.contractId, name]));
  const problems: string[] = [];
  const native = args.map(a => { try { return scValToNative(a); } catch { return undefined; } });
  const names_ = PARAMS[method];
  if (!names_) problems.push(L(`A função ${method} não faz parte do Colofon.`, `The function ${method} is not part of Colofon.`));
  const calls: ReviewCall[] = [];
  const target = names.get(contract);
  if (!target) problems.push(L(`O contrato ${short(contract)} não é do Colofon. Nada será assinado.`, `The contract ${short(contract)} is not a Colofon contract. Nothing will be signed.`));
  else if (names_ && names_.length !== args.length) problems.push(L(`A função ${method} recebeu ${args.length} argumentos, esperava ${names_.length}.`, `The function ${method} got ${args.length} arguments, expected ${names_.length}.`));
  calls.push({ contract, contractName: target ?? short(contract), fn: method, lines: (names_ ?? []).map((n, i) => `${n}: ${describeArg(n, native[i], asset)}`) });

  if (method === 'deposit') {
    const vault = contracts.vault?.contractId;
    if (!asset) problems.push(L('O ativo do plano não foi lido; a transferência do depósito não pode ser conferida.', 'The plan asset was not read, so the transfer a deposit performs cannot be checked.'));
    else if (target === 'vault' && vault) calls.push({ contract: asset.contractId, contractName: `${asset.symbol} (${L('ativo do plano', 'plan asset')})`, fn: 'transfer', lines: [`from: ${describeArg('from', native[1])}`, `to: ${L('cofre do Colofon', 'Colofon vault')} (${short(vault)})`, `amount: ${describeArg('amount', native[2], asset)}`] });
  }
  if (asset && method === 'deposit' && contract === asset.contractId) problems.push(L('Um depósito deve chamar o cofre, não o ativo.', 'A deposit must call the vault, not the asset.'));
  return { calls, problems, ok: problems.length === 0 };
}
