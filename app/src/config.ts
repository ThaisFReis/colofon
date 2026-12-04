import { Address, nativeToScVal, xdr, StrKey } from '@stellar/stellar-sdk';
import { amount } from './domain.ts';
import { AppError, L } from './i18n.ts';
export const u64 = (n: bigint | string) => nativeToScVal(BigInt(n), { type: 'u64' });
export const address = (s: string) => new Address(s).toScVal();
export function validAccount(s: string) { return StrKey.isValidEd25519PublicKey(s); }
export type CreateInput = { asset: string; value: string; guardians: string[]; threshold: number; inactivity: number; grace: number; challenge: number; trust: string; mode: 'Designated' | 'Trust' };
export function validateCreate(input: CreateInput, wallet: string) {
  if (!StrKey.isValidContract(input.asset)) throw new AppError(L('Informe o endereço de contrato do ativo de teste.', 'Enter the contract address of the test asset.'));
  if (!input.guardians.length || input.guardians.length > 10 || input.guardians.some(g => !validAccount(g) || g === wallet) || new Set(input.guardians).size !== input.guardians.length) throw new AppError(L('Escolha de 1 a 10 guardiões diferentes, com endereços válidos e diferentes do titular.', 'Choose 1 to 10 distinct guardians, with valid addresses other than the owner.'));
  if (!Number.isInteger(input.threshold) || input.threshold < 1 || input.threshold > input.guardians.length) throw new AppError(L('O quórum precisa estar entre 1 e o total de guardiões.', 'The quorum must be between 1 and the number of guardians.'));
  for (const days of [input.inactivity, input.grace, input.challenge]) if (!Number.isInteger(days) || days < 1 || days > 3650) throw new AppError(L('Escolha prazos inteiros entre 1 e 3.650 dias.', 'Choose whole periods between 1 and 3,650 days.'));
  if (input.mode === 'Trust' && !validAccount(input.trust)) throw new AppError(L('Informe a conta pública do trust.', 'Enter the public account of the trust.'));
}
export function configScVal(input: CreateInput): xdr.ScVal {
  const values: Record<string, xdr.ScVal> = {
    asset: address(input.asset), destination: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(input.mode), ...(input.mode === 'Trust' ? [address(input.trust)] : [])]),
    guardians: xdr.ScVal.scvVec(input.guardians.map(address)), threshold: nativeToScVal(input.threshold, { type: 'u32' }),
    inactivity_secs: u64(BigInt(input.inactivity) * 86400n), grace_secs: u64(BigInt(input.grace) * 86400n), challenge_secs: u64(BigInt(input.challenge) * 86400n), claim_window_secs: u64(31536000n)
  };
  return xdr.ScVal.scvMap(Object.keys(values).sort().map(key => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: values[key] })));
}
export const depositArgs = (id: string, wallet: string, value: string, decimals: number) => [u64(id), address(wallet), nativeToScVal(amount(value, decimals), { type: 'i128' })];
export const hashArg = (bytes: Uint8Array) => nativeToScVal(bytes, { type: 'bytes' });
