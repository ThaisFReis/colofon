import { Buffer } from 'buffer/';
import { Account, Asset, BASE_FEE, Contract, Keypair, Networks, Operation, Transaction, TransactionBuilder, scValToNative, rpc, xdr } from '@stellar/stellar-sdk';
import { pickWallet, restoreWallet, signXdr, signXdrOutcome, walletAddress, walletNetwork } from './wallet.ts';
import { isSmartAccount, validClassicAccount } from './config.ts';
import { reviewCall, type Review } from './review.ts';
import { AppError, L } from './i18n.ts';
import artifacts from '../../caatinga.artifacts.json';
import { submitTracked, recoverTracked, PendingTransaction, type PendingRecord } from './transactions.ts';
export { PendingTransaction } from './transactions.ts';
import { planId, classicAsset, type Snapshot } from './domain';
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
export const contracts = artifacts.networks.testnet.contracts;
import { RPC_URL, readPlan, readLifecycle } from './contracts.ts';
export { isNullifierUsed } from './contracts.ts';
export const server = new rpc.Server(RPC_URL);
const reader = Keypair.random().publicKey(); // Public simulation source only; no private key is stored or used.
import { u64 } from './config.ts';
/** Token (SAC) queries only: the asset is chosen per plan and has no generated binding. */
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
  return { symbol: name === 'native' ? 'XLM' : symbol, decimals, classic: classicAsset(name) };
}
export async function loadPlan(id: string): Promise<Snapshot> {
  const key = planId(id);
  const plan = await readPlan(key);
  const [[status, vault, proposal, estate], asset] = await Promise.all([readLifecycle(key), assetInfo(plan.config.asset)]);
  if (![0, 1, 2, 3].includes(status.state)) throw new AppError(L('Estado do plano não reconhecido.', 'Unrecognized plan state.'));
  return { id, plan, status, vault, proposal: proposal ?? null, estate: estate ?? null, asset, at: Date.now() };
}
export async function connect() {
  let address: string;
  try { address = await pickWallet(); } catch (e) {
    throw new AppError(L('Nenhuma carteira foi conectada. Instale uma carteira Stellar (por exemplo Varial ou xBull) e tente de novo.', 'No wallet was connected. Install a Stellar wallet (for example Varial or xBull) and try again.'));
  }
  if (!address) throw new AppError(L('A carteira não autorizou o acesso.', 'The wallet did not authorize access.'));
  await checkWallet(address);
  return address;
}
/** Silent reconnect after a page reload: no popup, only what the wallet kit remembered. */
export async function restoreSession() {
  const address = await restoreWallet();
  return /^[GC][A-Z2-7]{55}$/.test(address) ? address : '';
}
async function checkWallet(expected: string) {
  const [account, network] = await Promise.all([walletAddress().catch(() => ''), walletNetwork()]);
  if (account !== expected) throw new AppError(L('A carteira mudou. Conecte novamente antes de assinar.', 'The wallet changed. Connect again before signing.'));
  if (network && network !== Networks.TESTNET) throw new AppError(L('Selecione a rede de testes da Stellar na carteira.', 'Select the Stellar testnet in the wallet.'));
}
export async function receipt(record: PendingRecord) {
  if (record.network && record.network !== Networks.TESTNET) throw new AppError(L('Esta transação pertence a outra rede. Confira o registro na rede de origem.', 'This transaction belongs to another network. Check it on the original network.'));
  const expected = ['create_plan', 'update_plan'].includes(record.method) ? contracts.registry.contractId : ['deposit', 'withdraw', 'claim_estate', 'claim_zk', 'sweep'].includes(record.method) ? contracts.vault.contractId : contracts.trigger.contractId;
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
  // A trustline is a classic operation: a smart account (C...) holds the asset as a contract balance and needs none.
  if (!validClassicAccount(wallet)) throw new AppError(L('Esta conta é um contrato e não usa trustline. Use uma conta que comece com G para criar a trustline.', 'This account is a contract and does not use a trustline. Use an account that starts with G to create the trustline.'));
  await checkWallet(wallet);
  const tx = new TransactionBuilder(await server.getAccount(wallet), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset: new Asset(code, issuer) })).setTimeout(180).build();
  progress(L('Confira na carteira a autorização para receber o ativo e assine para continuar.', 'Review the trustline in your wallet and sign to continue.'));
  const signedXdr = await signXdr(tx.toXDR(), wallet, Networks.TESTNET).catch(() => { throw new AppError(L('Assinatura cancelada.', 'Signature cancelled.')); });
  await checkWallet(wallet);
  const signedTx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
  if (!(signedTx instanceof Transaction) || !Buffer.from(signedTx.hash()).equals(Buffer.from(tx.hash()))) {
    throw new AppError(L('A carteira retornou uma transação diferente da preparada. Nada foi enviado.', 'The wallet returned a transaction different from the prepared one. Nothing was sent.'));
  }
  const sent = await server.sendTransaction(signedTx);
  if (sent.status === 'ERROR') throw new AppError(L('A rede recusou a autorização para receber o ativo. Confira o XLM da conta e tente novamente.', 'The network refused the trustline. Check the account\'s XLM and try again.'));
  progress(L('Enviando para a rede… aguardando confirmação.', 'Sending to the network… waiting for confirmation.'));
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== 'SUCCESS') throw new AppError(L('A autorização para receber o ativo não foi confirmada. Confira a carteira antes de tentar de novo.', 'The trustline was not confirmed. Check the wallet before trying again.'));
}
/** Public, funded classic account used only as the source (sequence number and fee payer) of a smart-account transaction. Experimental. */
const nidoSource = import.meta.env?.VITE_NIDO_SIM_SOURCE as string | undefined;
export type InvokeOptions = { asset?: { contractId: string; symbol: string; decimals: number }; onReview?: (review: Review | null) => void };
export async function invoke(wallet: string, contract: string, method: string, args: xdr.ScVal[], progress: (s: string) => void, options: InvokeOptions = {}) {
  const review = reviewCall({ contract, method, args, contracts, asset: options.asset });
  options.onReview?.(review);
  try {
    if (!review.ok) throw new AppError(review.problems.join(' '));
    return await send(wallet, contract, method, args, progress);
  } finally { options.onReview?.(null); }
}
async function send(wallet: string, contract: string, method: string, args: xdr.ScVal[], progress: (s: string) => void) {
  await checkWallet(wallet);
  if (isSmartAccount(wallet)) return sendSmart(wallet, contract, method, args, progress);
  progress(L('Preparando a transação e conferindo as regras do plano…', 'Preparing the transaction and checking the plan rules…'));
  const account = await server.getAccount(wallet);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(180).build();
  const prepared = await server.prepareTransaction(tx);
  progress(L('Confira a transação na carteira e assine para continuar.', 'Review the transaction in your wallet and sign to continue.'));
  const signedXdr = await signXdr(prepared.toXDR(), wallet, Networks.TESTNET).catch(() => { throw new AppError(L('Assinatura cancelada.', 'Signature cancelled.')); });
  await checkWallet(wallet);
  const signedTx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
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
/**
 * Smart account (C...), for example a Nido passkey account. EXPERIMENTAL and flag-gated: the account is a contract,
 * so the transaction needs a classic source (VITE_NIDO_SIM_SOURCE), the wallet authorizes the call with the passkey,
 * and only a wallet that submits the transaction itself (`submitted: true`, Nido's relayer) can finish it. Nothing is
 * broadcast from here: with no fee payer of ours, a signed envelope that was not submitted could not be sent anyway.
 */
async function sendSmart(wallet: string, contract: string, method: string, args: xdr.ScVal[], progress: (s: string) => void) {
  if (!nidoSource || !validClassicAccount(nidoSource)) throw new AppError(L('Contas de contrato (passkey) ainda são experimentais e não estão configuradas neste ambiente.', 'Contract (passkey) accounts are still experimental and are not configured in this environment.'));
  progress(L('Preparando a transação para a conta de passkey (experimental)…', 'Preparing the transaction for the passkey account (experimental)…'));
  const tx = new TransactionBuilder(await server.getAccount(nidoSource), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(180).build();
  const prepared = await server.prepareTransaction(tx);
  progress(L('Confirme com a sua passkey na janela da Nido.', 'Confirm with your passkey in the Nido window.'));
  const out = await signXdrOutcome(prepared.toXDR(), wallet, Networks.TESTNET).catch(() => { throw new AppError(L('Assinatura cancelada.', 'Signature cancelled.')); });
  if (!out.submitted || !/^[a-f\d]{64}$/i.test(out.value)) throw new AppError(L('A carteira devolveu a transação assinada, mas não a enviou. Nada foi enviado pelo app.', 'The wallet returned the signed transaction but did not submit it. The app sent nothing.'));
  const hash = out.value.toLowerCase();
  const latest = await server.getLatestLedger();
  const record: PendingRecord = { hash, wallet, method, contract, network: Networks.TESTNET, planId: method === 'create_plan' ? undefined : String(scValToNative(args[0])), maxTime: Number(prepared.timeBounds?.maxTime), startLedger: latest.sequence };
  return submitTracked(record, { storage: localStorage,
    send: async () => ({ status: 'PENDING' }), // already broadcast by the wallet: never send it again
    poll: async () => {
      progress(L('Enviado pela carteira… aguardando confirmação.', 'Submitted by the wallet… waiting for confirmation.'));
      const done = await server.pollTransaction(hash, { attempts: 30 });
      return { status: done.status, value: done.status === 'SUCCESS' && done.returnValue ? scValToNative(done.returnValue) : undefined };
    }
  });
}

export { configScVal, depositArgs, hashArg, validateCreate, validAccount, isSmartAccount, address, u64, type CreateInput } from './config.ts';
