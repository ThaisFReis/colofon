import { nativeToScVal } from '@stellar/stellar-sdk';
import { amount, planId, type Config, type Snapshot } from './domain.ts';
import { planConfigScVal, u64, validAccount } from './config.ts';
import { AppError, L, lang } from './i18n.ts';
export type OwnerAction = 'deposit' | 'withdraw' | 'update_plan' | 'revoke';
export function ownerBlock(s: Snapshot, wallet: string, action: OwnerAction): string | null {
  if (!wallet) return L('Conecte a carteira do titular.', "Connect the owner's wallet.");
  if (wallet !== s.plan.owner) return L('Esta carteira não é titular deste plano.', 'This wallet does not own this plan.');
  if (s.vault.released || s.status.state === 2) return L('O plano foi liberado. O titular não pode mais alterar ou movimentar o cofre.', 'The plan has been executed. The owner can no longer change or move the vault balance.');
  if (action === 'withdraw') {
    if (s.status.state === 1) return L('Dê o sinal de vida para cancelar o prazo de espera antes de sacar.', 'Check in to cancel the grace period before withdrawing.');
    if (s.status.state === 0 || s.status.state === 3) return null;
  }
  if (action === 'update_plan') {
    if (s.status.state === 0) return null;
    return L('O plano só pode ser editado enquanto estiver ativo. No prazo de espera, dê o sinal de vida primeiro.', 'The plan can only be edited while active. During grace, check in first.');
  }
  if ((action === 'revoke' || action === 'deposit') && (s.status.state === 0 || s.status.state === 1)) return null;
  return L('O plano está encerrado. Você pode sacar o saldo não liberado, mas não pode reativar ou depositar.', 'The plan is closed. You may withdraw the unreleased balance, but cannot reactivate it or deposit.');
}
export function assertOwnerAction(s: Snapshot, wallet: string, action: OwnerAction) {
  const reason = ownerBlock(s, wallet, action); if (reason) throw new AppError(reason);
}
/** No thousands separators: use the decimal separator of the selected language. */
export function ownerAmount(value: string, decimals: number) {
  if ((lang() === 'pt' && value.includes('.')) || (lang() === 'en' && value.includes(','))) throw new AppError(L('Use vírgula para decimais e não use separador de milhar.', 'Use a decimal point and no thousands separator.'));
  return amount(value, decimals);
}
export function withdrawArgs(s: Snapshot, wallet: string, value: string) {
  assertOwnerAction(s, wallet, 'withdraw');
  const requested = ownerAmount(value, s.asset.decimals);
  if (requested > s.vault.balance) throw new AppError(L('O valor ultrapassa o saldo do cofre.', 'The amount exceeds the vault balance.'));
  // The destination is fixed to plan.owner by the contract, never supplied by the form.
  return [u64(planId(s.id)), nativeToScVal(requested, { type: 'i128' })];
}
export const PERIOD_KEYS = ['inactivity_secs', 'grace_secs', 'challenge_secs', 'claim_window_secs'] as const;
export type PeriodKey = typeof PERIOD_KEYS[number];
export const UNITS = { days: 86400n, hours: 3600n, minutes: 60n, seconds: 1n };
export type Period = { value: string; unit: keyof typeof UNITS };
export type EditDraft = {
  mode: 'Designated' | 'Trust' | 'Heirs'; trust: string;
  guardians: string[]; threshold: number;
  periods: Record<PeriodKey, Period>;
  replacementRoot: string; materialsReady: boolean;
};
const U64_MAX = (1n << 64n) - 1n;
const FIELD = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
export function displayPeriod(seconds: bigint): Period {
  for (const [unit, factor] of Object.entries(UNITS)) {
    if (seconds % factor === 0n) return { value: String(seconds / factor), unit: unit as keyof typeof UNITS };
  }
  return { value: String(seconds), unit: 'seconds' };
}
export function periodSeconds(period: Period) {
  if (!/^[1-9]\d{0,19}$/.test(period.value) || !(period.unit in UNITS)) throw new AppError(L('Informe um prazo inteiro e positivo.', 'Enter a positive whole period.'));
  const result = BigInt(period.value) * UNITS[period.unit];
  if (result > U64_MAX) throw new AppError(L('O prazo ultrapassa o limite do contrato.', 'The period exceeds the contract limit.'));
  return result;
}
export function editDraft(c: Config): EditDraft {
  const mode = c.destination[0];
  if (!['Trust', 'Designated', 'Heirs'].includes(mode)) throw new AppError(L('Destino não reconhecido.', 'Unrecognized destination.'));
  return { mode: mode as EditDraft['mode'], trust: mode === 'Trust' ? String(c.destination[1]) : '', guardians: [...c.guardians], threshold: c.threshold,
    periods: Object.fromEntries(PERIOD_KEYS.map(key => [key, displayPeriod(c[key])])) as EditDraft['periods'], replacementRoot: '', materialsReady: false };
}
export function editedConfig(s: Snapshot, draft: EditDraft, wallet: string): Config {
  assertOwnerAction(s, wallet, 'update_plan');
  const guardians = draft.guardians.map(g => g.trim());
  if (!guardians.length || guardians.length > 10 || guardians.some(g => !validAccount(g) || g === s.plan.owner) || new Set(guardians).size !== guardians.length) throw new AppError(L('Escolha de 1 a 10 guardiões diferentes, com endereços válidos e diferentes do titular.', 'Choose 1 to 10 distinct guardians, with valid addresses other than the owner.'));
  if (!Number.isInteger(draft.threshold) || draft.threshold < 1 || draft.threshold > guardians.length) throw new AppError(L('O quórum precisa estar entre 1 e o total de guardiões.', 'The quorum must be between 1 and the number of guardians.'));
  const old = s.plan.config;
  let destination: Config['destination'];
  if (old.destination[0] === 'Heirs') {
    if (draft.mode !== 'Heirs') throw new AppError(L('Nesta edição, mantenha o modo privado do plano.', 'Keep this plan in private mode in this editor.'));
    let root = BigInt(String(old.destination[1]));
    if (draft.replacementRoot.trim()) {
      if (!/^[1-9]\d{0,77}$/.test(draft.replacementRoot.trim())) throw new AppError(L('Informe apenas a raiz pública decimal gerada para a nova lista.', 'Enter only the decimal public root generated for the new list.'));
      const next = BigInt(draft.replacementRoot.trim());
      if (next >= FIELD) throw new AppError(L('A nova raiz está fora do formato aceito pelo plano.', 'The new root is outside the format accepted by the plan.'));
      if (next !== root && !draft.materialsReady) throw new AppError(L('Gere e entregue os novos kits e o pacote antes de trocar a raiz. Os materiais antigos deixarão de conferir.', 'Generate and deliver the new kits and package before replacing the root. The old materials will no longer match.'));
      root = next;
    }
    destination = ['Heirs', root];
  } else {
    if (draft.mode !== 'Designated' && draft.mode !== 'Trust') throw new AppError(L('Escolha espólio ou trust.', 'Choose estate or trust.'));
    if (draft.mode === 'Trust' && !validAccount(draft.trust.trim())) throw new AppError(L('Informe a conta pública do trust.', 'Enter the public account of the trust.'));
    destination = draft.mode === 'Trust' ? ['Trust', draft.trust.trim()] : ['Designated'];
  }
  return { asset: old.asset, destination, guardians, threshold: draft.threshold,
    ...Object.fromEntries(PERIOD_KEYS.map(key => [key, periodSeconds(draft.periods[key])])) } as Config;
}
export function configFingerprint(c: Config) {
  return planConfigScVal(c).toXDR('base64');
}
export function assertUnchangedPlan(original: Snapshot, fresh: Snapshot) {
  if (original.id !== fresh.id || original.plan.owner !== fresh.plan.owner || configFingerprint(original.plan.config) !== configFingerprint(fresh.plan.config)) {
    throw new AppError(L('O plano mudou desde que você abriu a edição. Atualize os dados e revise novamente.', 'The plan changed since you opened the editor. Refresh the data and review it again.'));
  }
}
export function updateArgs(s: Snapshot, draft: EditDraft, wallet: string) {
  return [u64(planId(s.id)), planConfigScVal(editedConfig(s, draft, wallet))];
}
export function closingWord() { return L('ENCERRAR', 'CLOSE'); }
export function revokeArgs(s: Snapshot, wallet: string, confirmation: string) {
  assertOwnerAction(s, wallet, 'revoke');
  if (confirmation !== closingWord()) throw new AppError(L('Digite ENCERRAR para confirmar.', 'Type CLOSE to confirm.'));
  return [u64(planId(s.id))];
}
