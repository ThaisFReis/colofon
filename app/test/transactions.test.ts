import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CREATED_KEY, PENDING_KEY, PendingTransaction, FinalTransactionError, readPending, recoverTracked, submitTracked, type PendingRecord, type StorageLike } from '../src/transactions.ts';
function memory() { const map = new Map<string, string>(); const writes: string[] = []; return { map, writes, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { writes.push(k); map.set(k, v); }, removeItem: (k: string) => { writes.push('-' + k); map.delete(k); } }; }
const record: PendingRecord = { hash: 'a'.repeat(64), wallet: 'GOWNER', method: 'create_plan', maxTime: 200, startLedger: 10 };
test('creation receipt is durable before pending record is cleared', async () => {
  const storage = memory();
  const result = await submitTracked(record, { storage, send: async () => { assert.equal(readPending(storage)?.hash, record.hash); return { status: 'PENDING' }; }, poll: async () => ({ status: 'SUCCESS', value: 12n }) });
  assert.equal(result.value, 12n); assert.equal(storage.getItem(CREATED_KEY), '12');
  assert.deepEqual(storage.writes, [PENDING_KEY, CREATED_KEY, '-' + PENDING_KEY]);
});
test('ambiguous send response persists the hash and blocks another submission', async () => {
  const storage = memory(); let sends = 0;
  const transport = { storage, send: async () => { sends++; throw new Error('connection lost'); }, poll: async () => ({ status: 'SUCCESS' }) };
  await assert.rejects(submitTracked(record, transport), PendingTransaction);
  await assert.rejects(submitTracked(record, transport), /transação pendente/);
  assert.equal(sends, 1);
  await recoverTracked(readPending(storage)!, { storage, get: async () => ({ status: 'SUCCESS', value: 13n }) });
  assert.equal(storage.getItem(CREATED_KEY), '13'); assert.equal(readPending(storage), null);
});
test('poll timeout and TRY_AGAIN_LATER are recoverable without automatic resend', async () => {
  const storage = memory();
  await assert.rejects(submitTracked(record, { storage, send: async () => ({ status: 'TRY_AGAIN_LATER' }), poll: async () => { throw new Error('timeout'); } }), PendingTransaction);
  assert.equal(readPending(storage)?.hash, record.hash);
});
test('rejection and ledger failure allow a later explicit retry', async () => {
  for (const status of ['ERROR', 'FAILED']) {
    const storage = memory();
    await assert.rejects(submitTracked(record, { storage, send: async () => ({ status: status === 'ERROR' ? 'ERROR' : 'PENDING' }), poll: async () => ({ status }) }), FinalTransactionError);
    assert.equal(readPending(storage), null); assert.equal(storage.getItem(CREATED_KEY), null);
  }
});
test('creation with unreadable return value remains blocked, and storage failure cannot lose the receipt', async () => {
  const storage = memory();
  await assert.rejects(submitTracked(record, { storage, send: async () => ({ status: 'PENDING' }), poll: async () => ({ status: 'SUCCESS' }) }), /número não pôde ser lido/);
  assert.ok(readPending(storage));
  const unavailable: StorageLike = { ...storage, setItem: (k, v) => { if (k === CREATED_KEY) throw new Error('quota'); storage.setItem(k, v); } };
  await assert.rejects(recoverTracked(record, { storage: unavailable, get: async () => ({ status: 'SUCCESS', value: 12n }) }), /quota/);
  assert.ok(readPending(storage));
});
test('expiry only unlocks when the RPC retains the entire validity window', async () => {
  for (const oldestLedger of [9, 11]) {
    const storage = memory(); storage.setItem(PENDING_KEY, JSON.stringify(record));
    await assert.rejects(recoverTracked(record, { storage, get: async () => ({ status: 'NOT_FOUND', oldestLedger, latestLedgerCloseTime: 201 }) }), oldestLedger === 9 ? FinalTransactionError : PendingTransaction);
    assert.equal(readPending(storage) === null, oldestLedger === 9);
  }
  const storage = memory(); storage.setItem(PENDING_KEY, JSON.stringify(record));
  await assert.rejects(recoverTracked(record, { storage, get: async () => ({ status: 'NOT_FOUND', oldestLedger: 9, latestLedgerCloseTime: 199 }) }), PendingTransaction);
  assert.ok(readPending(storage));
});
test('deposit recovery never creates another plan or changes the destination', async () => {
  const storage = memory(); const deposit = { ...record, method: 'deposit', planId: '12' };
  storage.setItem(PENDING_KEY, JSON.stringify(deposit));
  const result = await recoverTracked(deposit, { storage, get: async () => ({ status: 'SUCCESS' }) });
  assert.equal(result.hash, record.hash); assert.equal(storage.getItem(CREATED_KEY), null);
});
