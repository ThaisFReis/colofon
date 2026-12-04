import { Buffer } from 'buffer/';
import { Account, Asset, BASE_FEE, Contract, Keypair, Networks, Operation, Transaction, TransactionBuilder, scValToNative, rpc, xdr } from '@stellar/stellar-sdk';
import { getAddress, getNetworkDetails, isConnected, requestAccess, signTransaction } from '@stellar/freighter-api';
import { AppError, L } from './i18n.ts';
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
  if (!sim.result) throw new AppError(L('A rede não retornou o resultado da consulta.', 'The network returned no result for the query.'));
  return scValToNative(sim.result.retval) as T;
}
export async function assetInfo(asset: string) {
  const [symbol, decimals, name] = await Promise.all([read<string>(asset, 'symbol'), read<number>(asset, 'decimals'), read<string>(asset, 'name')]);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new AppError(L('Precisão do ativo não suportada.', 'Unsupported asset precision.'));
  return { symbol, decimals, classic: classicAsset(name) };
}
export async function loadPlan(id: string): Promise<Snapshot> {
  const args = [u64(planId(id))];
  const plan = await read<Plan>(contracts.registry.contractId, 'get_plan', args);
  const [status, vault, proposal, estate, asset] = await Promise.all([
    read<Status>(contracts.trigger.contractId, 'state', args), read<Vault>(contracts.vault.contractId, 'plan_state', args),
    read<Proposal | null>(contracts.trigger.contractId, 'estate_proposal', args), read<[string, Uint8Array] | null>(contracts.trigger.contractId, 'estate_of', args), assetInfo(plan.config.asset)
  ]);
  if (![0, 1, 2, 3].includes(status.state)) throw new AppError(L('Estado do plano não reconhecido.', 'Unrecognized plan state.'));
  return { id, plan, status, vault, proposal: proposal ?? null, estate: estate ?? null, asset, at: Date.now() };
}
export async function connect() {
  const installed = await isConnected();
  if (!installed.isConnected || installed.error) throw new AppError(L('Instale ou desbloqueie a Freighter para continuar.', 'Install or unlock Freighter to continue.'));
  const access = await requestAccess();
  if (access.error || !access.address) throw access.error?.message ? new Error(access.error.message) : new AppError(L('A carteira não autorizou o acesso.', 'The wallet did not authorize access.'));
  await checkWallet(access.address);
  return access.address;
}
async function checkWallet(expected: string) {
  const [account, network] = await Promise.all([getAddress(), getNetworkDetails()]);
  if (account.error || account.address !== expected) throw new AppError(L('A carteira mudou. Conecte novamente antes de assinar.', 'The wallet changed. Connect again before signing.'));
  if (network.error || network.networkPassphrase !== Networks.TESTNET) throw new AppError(L('Selecione a rede de testes da Stellar na Freighter.', 'Select the Stellar testnet in Freighter.'));
}
export async function receipt(record: PendingRecord) {
  if (record.network && record.network !== Networks.TESTNET) throw new AppError(L('Esta transação pertence a outra rede. Confira o registro na rede de origem.', 'This transaction belongs to another network. Check it on the original network.'));
  const expected = record.method === 'create_plan' ? contracts.registry.contractId : ['deposit', 'claim_estate', 'claim_zk', 'sweep'].includes(record.method) ? contracts.vault.contractId : contracts.trigger.contractId;
  if (record.contract && record.contract !== expected) throw new AppError(L('Esta transação pertence a outra versão dos contratos. Confira o explorador antes de continuar.', 'This transaction belongs to another version of the contracts. Check the explorer before continuing.'));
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
  progress(L('Confira a trustline na Freighter e assine para continuar.', 'Review the trustline in Freighter and sign to continue.'));
  const signed = await signTransaction(tx.toXDR(), { networkPassphrase: Networks.TESTNET, address: wallet });
  if (signed.error || !signed.signedTxXdr) throw signed.error?.message ? new Error(signed.error.message) : new AppError(L('Assinatura cancelada.', 'Signature cancelled.'));
  await checkWallet(wallet);
  const signedTx = TransactionBuilder.fromXDR(signed.signedTxXdr, Networks.TESTNET);
  if (!(signedTx instanceof Transaction) || !Buffer.from(signedTx.hash()).equals(Buffer.from(tx.hash()))) {
    throw new AppError(L('A carteira retornou uma transação diferente da preparada. Nada foi enviado.', 'The wallet returned a transaction different from the prepared one. Nothing was sent.'));
  }
  const sent = await server.sendTransaction(signedTx);
  if (sent.status === 'ERROR') throw new AppError(L('A rede recusou a trustline. Confira o XLM da conta e tente novamente.', 'The network refused the trustline. Check the account\'s XLM and try again.'));
  progress(L('Enviando para a rede… aguardando confirmação.', 'Sending to the network… waiting for confirmation.'));
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== 'SUCCESS') throw new AppError(L('A trustline não foi confirmada. Confira a carteira antes de tentar de novo.', 'The trustline was not confirmed. Check the wallet before trying again.'));
}
export async function invoke(wallet: string, contract: string, method: string, args: xdr.ScVal[], progress: (s: string) => void) {
  await checkWallet(wallet);
  progress(L('Preparando a transação e conferindo as regras do plano…', 'Preparing the transaction and checking the plan rules…'));
  const account = await server.getAccount(wallet);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(180).build();
  const prepared = await server.prepareTransaction(tx);
  progress(L('Confira a transação na Freighter e assine para continuar.', 'Review the transaction in Freighter and sign to continue.'));
  const signed = await signTransaction(prepared.toXDR(), { networkPassphrase: Networks.TESTNET, address: wallet });
  if (signed.error || !signed.signedTxXdr) throw signed.error?.message ? new Error(signed.error.message) : new AppError(L('Assinatura cancelada.', 'Signature cancelled.'));
  await checkWallet(wallet);
  const signedTx = TransactionBuilder.fromXDR(signed.signedTxXdr, Networks.TESTNET);
  if (!(signedTx instanceof Transaction) || !Buffer.from(signedTx.hash()).equals(Buffer.from(prepared.hash()))) {
    throw new AppError(L('A carteira retornou uma transação diferente da preparada. Nada foi enviado.', 'The wallet returned a transaction different from the prepared one. Nothing was sent.'));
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
      progress(L('Enviando para a rede… aguardando confirmação.', 'Sending to the network… waiting for confirmation.'));
      const done = await server.pollTransaction(hash, { attempts: 30 });
      return { status: done.status, value: done.status === 'SUCCESS' && done.returnValue ? scValToNative(done.returnValue) : undefined };
    }
  });
}

export { configScVal, depositArgs, hashArg, validateCreate, validAccount, address, u64, type CreateInput } from './config.ts';
