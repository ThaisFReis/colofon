import { Buffer } from 'buffer/';
import { Account, Asset, BASE_FEE, Contract, Keypair, Networks, Operation, Transaction, TransactionBuilder, scValToNative, rpc, xdr } from '@stellar/stellar-sdk';
import { getAddress, getNetworkDetails, isConnected, requestAccess, signTransaction } from '@stellar/freighter-api';
import artifacts from '../../caatinga.artifacts.json';
import { submitTracked, recoverTracked, PendingTransaction, type PendingRecord } from './transactions.ts';
export { PendingTransaction } from './transactions.ts';
import { planId, classicAsset, type Snapshot, type Plan, type Status, type Vault, type Proposal } from './domain';
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
export const contracts = artifacts.networks.testnet.contracts;
export const server = new rpc.Server(import.meta.env?.VITE_RPC_URL || 'https://soroban-testnet.stellar.org');
const reader = Keypair.random().publicKey(); // Public simulation source only; no private key is stored or used.
import { u64 } from './config.ts';
export async function read<T>(contract: string, method: string, args: xdr.ScVal[] = []): Promise<T> {
  const tx = new TransactionBuilder(new Account(reader, '0'), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  if (!sim.result) throw new Error('A rede não retornou o resultado da consulta.');
  return scValToNative(sim.result.retval) as T;
}
export async function assetInfo(asset: string) {
  const [symbol, decimals, name] = await Promise.all([read<string>(asset, 'symbol'), read<number>(asset, 'decimals'), read<string>(asset, 'name')]);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error('Precisão do ativo não suportada.');
  return { symbol, decimals, classic: classicAsset(name) };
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
export async function receipt(record: PendingRecord) {
  if (record.network && record.network !== Networks.TESTNET) throw new Error('Esta transação pertence a outra rede. Confira o registro na rede de origem.');
  const expected = record.method === 'create_plan' ? contracts.registry.contractId : ['deposit', 'claim_estate', 'claim_zk', 'sweep'].includes(record.method) ? contracts.vault.contractId : contracts.trigger.contractId;
  if (record.contract && record.contract !== expected) throw new Error('Esta transação pertence a outra versão dos contratos. Confira o explorador antes de continuar.');
  return recoverTracked(record, { storage: localStorage, get: async () => {
    const result = await server.getTransaction(record.hash);
    return { ...result, value: result.status === 'SUCCESS' && result.returnValue ? scValToNative(result.returnValue) : undefined };
  } });
}
/**
 * Lets the wallet hold a classic asset. Not journaled like contract calls: signing
 * a second changeTrust for the same asset is harmless.
 */
export async function addTrustline(wallet: string, code: string, issuer: string, progress: (s: string) => void) {
  await checkWallet(wallet);
  const tx = new TransactionBuilder(await server.getAccount(wallet), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset: new Asset(code, issuer) })).setTimeout(180).build();
  progress('Confira a trustline na Freighter e assine para continuar.');
  const signed = await signTransaction(tx.toXDR(), { networkPassphrase: Networks.TESTNET, address: wallet });
  if (signed.error || !signed.signedTxXdr) throw new Error(signed.error?.message || 'Assinatura cancelada.');
  await checkWallet(wallet);
  const signedTx = TransactionBuilder.fromXDR(signed.signedTxXdr, Networks.TESTNET);
  if (!(signedTx instanceof Transaction) || !Buffer.from(signedTx.hash()).equals(Buffer.from(tx.hash()))) {
    throw new Error('A carteira retornou uma transação diferente da preparada. Nada foi enviado.');
  }
  const sent = await server.sendTransaction(signedTx);
  if (sent.status === 'ERROR') throw new Error('A rede recusou a trustline. Confira o XLM da conta e tente novamente.');
  progress('Enviando para a rede… aguardando confirmação.');
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== 'SUCCESS') throw new Error('A trustline não foi confirmada. Confira a carteira antes de tentar de novo.');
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
  if (!(signedTx instanceof Transaction) || !Buffer.from(signedTx.hash()).equals(Buffer.from(prepared.hash()))) {
    throw new Error('A carteira retornou uma transação diferente da preparada. Nada foi enviado.');
  }
  const hash = Array.from(signedTx.hash(), n => n.toString(16).padStart(2, '0')).join('');
  const latest = await server.getLatestLedger();
  const record: PendingRecord = {
    hash, wallet, method, contract, network: Networks.TESTNET,
    planId: method === 'create_plan' ? undefined : String(scValToNative(args[0])),
    maxTime: Number(signedTx.timeBounds?.maxTime), startLedger: latest.sequence
  };
  return submitTracked(record, { storage: localStorage,
    send: () => server.sendTransaction(signedTx),
    poll: async () => {
      progress('Enviando para a rede… aguardando confirmação.');
      const done = await server.pollTransaction(hash, { attempts: 30 });
      return { status: done.status, value: done.status === 'SUCCESS' && done.returnValue ? scValToNative(done.returnValue) : undefined };
    }
  });
}

export { configScVal, depositArgs, hashArg, validateCreate, validAccount, address, u64, type CreateInput } from './config.ts';
