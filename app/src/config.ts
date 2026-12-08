import { Address, nativeToScVal, xdr, StrKey } from '@stellar/stellar-sdk';
import { amount, type Config } from './domain.ts';
import { AppError, L } from './i18n.ts';
export const u64 = (n: bigint | string) => nativeToScVal(BigInt(n), { type: 'u64' });
export const address = (s: string) => new Address(s).toScVal();
/** A classic account (G...): the only kind that can hold a trustline or pay a transaction fee. */
export function validClassicAccount(s: string) { return StrKey.isValidEd25519PublicKey(s); }
/**
 * Any address the contracts accept as a person: a classic account (G...) or a smart account (C..., for
 * example a passkey account such as Nido). The contracts only call require_auth on an Address, which
 * works for both.
 */
export function validAccount(s: string) { return validClassicAccount(s) || StrKey.isValidContract(s); }
/** True for a smart account (a contract address): it cannot be a classic transaction source. */
export const isSmartAccount = (s: string) => StrKey.isValidContract(s);
export type CreateInput = { asset: string; value: string; guardians: string[]; threshold: number; inactivity: number; grace: number; challenge: number; trust: string; mode: 'Designated' | 'Trust' };
/** The same rules, one per field group, so the form can show them while the person types. */
export function guardiansIssue(guardians: string[], wallet: string): string | null {
  if (guardians.length && guardians.length <= 10 && guardians.every(g => validAccount(g) && g !== wallet) && new Set(guardians).size === guardians.length) return null;
  return L('Escolha de 1 a 10 guardiões diferentes, com endereços válidos e diferentes do titular.', 'Choose 1 to 10 distinct guardians, with valid addresses other than the owner.');
}
export function quorumIssue(threshold: number, total: number): string | null {
  return Number.isInteger(threshold) && threshold >= 1 && threshold <= total ? null : L('O quórum precisa estar entre 1 e o total de guardiões.', 'The quorum must be between 1 and the number of guardians.');
}
export function periodsIssue(days: number[]): string | null {
  return days.every(d => Number.isInteger(d) && d >= 1 && d <= 3650) ? null : L('Escolha prazos inteiros entre 1 e 3.650 dias.', 'Choose whole periods between 1 and 3,650 days.');
}
export function assetIssue(asset: string): string | null {
  if (!asset || StrKey.isValidContract(asset)) return null;
  if (validClassicAccount(asset)) return L('Isso é o endereço de uma conta (começa com G). O ativo é um contrato, e o endereço dele começa com C.', 'That is an account address (it starts with G). The asset is a contract, and its address starts with C.');
  return L('Endereço inválido. O contrato do ativo começa com C e tem 56 caracteres.', 'Invalid address. The asset contract starts with C and is 56 characters long.');
}
export function validateCreate(input: CreateInput, wallet: string) {
  if (!StrKey.isValidContract(input.asset)) throw new AppError(L('Informe o endereço de contrato do ativo de teste.', 'Enter the contract address of the test asset.'));
  const issue = guardiansIssue(input.guardians, wallet) || quorumIssue(input.threshold, input.guardians.length) || periodsIssue([input.inactivity, input.grace, input.challenge]);
  if (issue) throw new AppError(issue);
  if (input.mode === 'Trust' && !validAccount(input.trust)) throw new AppError(L('Informe a conta pública do trust.', 'Enter the public account of the trust.'));
}
export function configScVal(input: CreateInput): xdr.ScVal {
  return planConfigScVal({
    asset: input.asset, destination: input.mode === 'Trust' ? ['Trust', input.trust] : ['Designated'],
    guardians: input.guardians, threshold: input.threshold,
    inactivity_secs: BigInt(input.inactivity) * 86400n, grace_secs: BigInt(input.grace) * 86400n,
    challenge_secs: BigInt(input.challenge) * 86400n, claim_window_secs: 31536000n,
  });
}
/** Shared encoding for create and edit. Preserve private roots and exact seconds. */
export function planConfigScVal(config: Config): xdr.ScVal {
  const [mode, value] = config.destination;
  if (!['Designated', 'Trust', 'Heirs'].includes(mode)) throw new AppError(L('Destino do plano não reconhecido.', 'Unrecognized plan destination.'));
  const destination: xdr.ScVal[] = [xdr.ScVal.scvSymbol(mode)];
  if (mode === 'Trust') destination.push(address(String(value)));
  if (mode === 'Heirs') destination.push(nativeToScVal(BigInt(String(value)), { type: 'u256' }));
  const values: Record<string, xdr.ScVal> = {
    asset: address(config.asset), destination: xdr.ScVal.scvVec(destination),
    guardians: xdr.ScVal.scvVec(config.guardians.map(address)), threshold: nativeToScVal(config.threshold, { type: 'u32' }),
    inactivity_secs: u64(config.inactivity_secs), grace_secs: u64(config.grace_secs),
    challenge_secs: u64(config.challenge_secs), claim_window_secs: u64(config.claim_window_secs),
  };
  return xdr.ScVal.scvMap(Object.keys(values).sort().map(key => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: values[key] })));
}
export const depositArgs = (id: string, wallet: string, value: string, decimals: number) => [u64(id), address(wallet), nativeToScVal(amount(value, decimals), { type: 'i128' })];
export const hashArg = (bytes: Uint8Array) => nativeToScVal(bytes, { type: 'bytes' });
