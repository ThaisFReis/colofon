import { Buffer } from 'buffer/';
import { Account, Address, BASE_FEE, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, scValToNative, rpc, xdr, StrKey } from '@stellar/stellar-sdk';
import { getAddress, getNetworkDetails, isConnected, requestAccess, signTransaction } from '@stellar/freighter-api';
import artifacts from '../../caatinga.artifacts.json';
import { amount, planId, type Snapshot, type Config, type Plan, type Status, type Vault, type Proposal } from './domain';
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
export const contracts = artifacts.networks.testnet.contracts;
export const server = new rpc.Server(import.meta.env.VITE_RPC_URL || 'https://soroban-testnet.stellar.org');
const reader = Keypair.random().publicKey(); // Public simulation source only; no private key is stored or used.
export const u64 = (n: bigint | string) => nativeToScVal(BigInt(n), { type: 'u64' });
export const address = (s: string) => new Address(s).toScVal();
export function validAccount(s: string) { return StrKey.isValidEd25519PublicKey(s); }
export async function read<T>(contract: string, method: string, args: xdr.ScVal[] = []): Promise<T> {
  const tx = new TransactionBuilder(new Account(reader, '0'), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  if (!sim.result) throw new Error('A rede não retornou o resultado da consulta.');
  return scValToNative(sim.result.retval) as T;
}
export async function assetInfo(asset: string) {
  const [symbol, decimals] = await Promise.all([read<string>(asset, 'symbol'), read<number>(asset, 'decimals')]);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error('Precisão do ativo não suportada.');
  return { symbol, decimals };
}
export async function loadPlan(id: string): Promise<Snapshot> {
  const args = [u64(planId(id))];
  const plan = await read<Plan>(contracts.registry.contractId, 'get_plan', args);
  const [status, vault, proposal, estate, asset] = await Promise.all([
    read<Status>(contracts.trigger.contractId, 'state', args), read<Vault>(contracts.vault.contractId, 'plan_state', args),
    read<Proposal | null>(contracts.trigger.contractId, 'estate_proposal', args), read<[string, Uint8Array] | null>(contracts.trigger.contractId, 'estate_of', args), assetInfo(plan.config.asset)
  ]);
  if (![0, 1, 2, 3].includes(status.state)) throw new Error('Estado do plano não reconhecido.');
  return { id, plan, status, vault, proposal: proposal ?? null, estate: estate ?? null, asset, at: Date.now() };
}
export async function connect() {
  const installed = await isConnected();
  if (!installed.isConnected || installed.error) throw new Error('Instale ou desbloqueie a Freighter para continuar.');
  const access = await requestAccess();
  if (access.error || !access.address) throw new Error(access.error?.message || 'A carteira não autorizou o acesso.');
  await checkWallet(access.address);
  return access.address;
}
async function checkWallet(expected: string) {
  const [account, network] = await Promise.all([getAddress(), getNetworkDetails()]);
  if (account.error || account.address !== expected) throw new Error('A carteira mudou. Conecte novamente antes de assinar.');
  if (network.error || network.networkPassphrase !== Networks.TESTNET) throw new Error('Selecione a rede de testes da Stellar na Freighter.');
}
export class PendingTransaction extends Error { constructor(readonly hash: string) { super('A confirmação ainda não chegou. Consulte a transação antes de enviar outra ação.'); } }
export async function receipt(hash: string) {
  const result = await server.getTransaction(hash);
  if (result.status === 'SUCCESS') return { hash, value: result.returnValue ? scValToNative(result.returnValue) : undefined };
  if (result.status === 'FAILED') throw new Error(`A transação ${hash} foi recusada no ledger. Confira o explorador.`);
  throw new PendingTransaction(hash);
}
export async function invoke(wallet: string, contract: string, method: string, args: xdr.ScVal[], progress: (s: string) => void) {
  await checkWallet(wallet);
  progress('Preparando a transação e conferindo as regras do plano…');
  const account = await server.getAccount(wallet);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(180).build();
  const prepared = await server.prepareTransaction(tx);
  progress('Confira a transação na Freighter e assine para continuar.');
  const signed = await signTransaction(prepared.toXDR(), { networkPassphrase: Networks.TESTNET, address: wallet });
  if (signed.error || !signed.signedTxXdr) throw new Error(signed.error?.message || 'Assinatura cancelada.');
  await checkWallet(wallet);
  const signedTx = TransactionBuilder.fromXDR(signed.signedTxXdr, Networks.TESTNET);
  // Persist before send: an interrupted response must never cause an accidental duplicate creation.
  const hash = Array.from(signedTx.hash(), n => n.toString(16).padStart(2, '0')).join('');
  localStorage.setItem('colofon:pending', JSON.stringify({ hash, wallet, method }));
  let sent;
  try { sent = await server.sendTransaction(signedTx); } catch { throw new PendingTransaction(hash); }
  if (sent.status === 'ERROR') { localStorage.removeItem('colofon:pending'); throw new Error('A rede recusou o envio. Nenhuma operação foi confirmada.'); }
  progress('Enviando para a rede… aguardando confirmação.');
  try {
    const done = await server.pollTransaction(hash, { attempts: 30 });
    if (done.status === 'NOT_FOUND') throw new PendingTransaction(hash);
    localStorage.removeItem('colofon:pending');
    if (done.status !== 'SUCCESS') throw new Error(`A transação ${hash} foi recusada no ledger.`);
    return { hash, value: done.returnValue ? scValToNative(done.returnValue) : undefined };
  } catch (e) {
    if (e instanceof PendingTransaction) throw e;
    if (localStorage.getItem('colofon:pending')) throw new PendingTransaction(hash);
    throw e;
  }
}
export type CreateInput = { asset: string; value: string; guardians: string[]; threshold: number; inactivity: number; grace: number; challenge: number; trust: string; mode: 'Designated' | 'Trust' };
export function validateCreate(input: CreateInput, wallet: string) {
  if (!StrKey.isValidContract(input.asset)) throw new Error('Informe o endereço de contrato do ativo de teste.');
  if (!input.guardians.length || input.guardians.length > 10 || input.guardians.some(g => !validAccount(g) || g === wallet) || new Set(input.guardians).size !== input.guardians.length) throw new Error('Escolha de 1 a 10 guardiões diferentes, com endereços válidos e diferentes do titular.');
  if (!Number.isInteger(input.threshold) || input.threshold < 1 || input.threshold > input.guardians.length) throw new Error('O quórum precisa estar entre 1 e o total de guardiões.');
  for (const days of [input.inactivity, input.grace, input.challenge]) if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('Escolha prazos inteiros entre 1 e 3.650 dias.');
  if (input.mode === 'Trust' && !validAccount(input.trust)) throw new Error('Informe a conta pública do trust.');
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
export const hashArg = (bytes: Uint8Array) => nativeToScVal(Buffer.from(bytes), { type: 'bytes' });
export type { Config };
