// Transaction recovery is independent from React and the wallet transport.
// Only public identifiers are persisted; never signed envelopes or private keys.
import { AppError, L } from './i18n.ts';
export type PendingRecord = {
  hash: string; wallet: string; method: string;
  network?: string; contract?: string; planId?: string;
  maxTime?: number; startLedger?: number;
};
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type Outcome = {
  status: string; value?: unknown;
  oldestLedger?: number; latestLedgerCloseTime?: number;
};
export const PENDING_KEY = 'colofon:pending';
export const CREATED_KEY = 'colofon:created-plan';
export class PendingTransaction extends AppError {
  readonly hash: string;
  constructor(hash: string) {
    super(L('A confirmação ainda não chegou. Consulte a transação antes de enviar outra ação.', 'Confirmation has not arrived yet. Check the transaction before sending another action.'));
    this.hash = hash;
  }
}
export class FinalTransactionError extends AppError {}
export function readPending(storage: StorageLike): PendingRecord | null {
  const raw = storage.getItem(PENDING_KEY);
  if (!raw) return null;
  const record = JSON.parse(raw);
  if (!record || !/^[a-f\d]{64}$/i.test(record.hash) || typeof record.wallet !== 'string' || typeof record.method !== 'string') {
    throw new AppError(L('O registro local da transação está incompleto. Confira o histórico na rede antes de continuar.', 'The local transaction record is incomplete. Check the history on the network before continuing.'));
  }
  return record;
}
function finish(record: PendingRecord, result: Outcome, storage: StorageLike) {
  if (result.status === 'FAILED') {
    storage.removeItem(PENDING_KEY);
    throw new FinalTransactionError(L(`A transação ${record.hash} foi recusada no ledger. Confira o explorador.`, `Transaction ${record.hash} was refused by the ledger. Check the explorer.`));
  }
  if (result.status !== 'SUCCESS') throw new PendingTransaction(record.hash);
  if (record.method === 'create_plan') {
    const id = String(result.value);
    if (!/^[1-9]\d*$/.test(id) || BigInt(id) > 18446744073709551615n) {
      // Keep the journal: a successful creation with an unreadable result must not be repeated.
      throw new AppError(L('O plano foi criado, mas seu número não pôde ser lido. Guarde a transação e confira o registro antes de criar outro.', 'The plan was created, but its number could not be read. Keep the transaction and check the registry before creating another.'));
    }
    // Commit the creation receipt before clearing the pending journal.
    storage.setItem(CREATED_KEY, id);
  }
  storage.removeItem(PENDING_KEY);
  return { hash: record.hash, value: result.value };
}
export async function submitTracked(record: PendingRecord, transport: {
  storage: StorageLike;
  send: () => Promise<{ status: string }>;
  poll: () => Promise<Outcome>;
}) {
  if (readPending(transport.storage)) throw new AppError(L('Confira a transação pendente antes de enviar outra operação.', 'Check the pending transaction before sending another operation.'));
  transport.storage.setItem(PENDING_KEY, JSON.stringify(record));
  let sent;
  try { sent = await transport.send(); } catch { throw new PendingTransaction(record.hash); }
  if (sent.status === 'ERROR') {
    transport.storage.removeItem(PENDING_KEY);
    throw new FinalTransactionError(L('A rede recusou o envio. Nenhuma operação foi confirmada.', 'The network refused the submission. No operation was confirmed.'));
  }
  let result;
  try { result = await transport.poll(); } catch { throw new PendingTransaction(record.hash); }
  return finish(record, result, transport.storage);
}
export async function recoverTracked(record: PendingRecord, transport: {
  storage: StorageLike; get: () => Promise<Outcome>;
}) {
  const result = await transport.get();
  if (result.status === 'NOT_FOUND' && record.maxTime && record.startLedger !== undefined
    && result.oldestLedger !== undefined && result.oldestLedger <= record.startLedger
    && result.latestLedgerCloseTime !== undefined && result.latestLedgerCloseTime > record.maxTime) {
    // No ledger in the transaction's validity window is missing from RPC retention.
    transport.storage.removeItem(PENDING_KEY);
    throw new FinalTransactionError(L('A transação expirou sem entrar na rede. Atualize o plano antes de tentar novamente.', 'The transaction expired without reaching the network. Refresh the plan before trying again.'));
  }
  return finish(record, result, transport.storage);
}
