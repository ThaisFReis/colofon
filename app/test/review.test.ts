import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Address, Keypair, StrKey, nativeToScVal } from '@stellar/stellar-sdk';
import { describeArg, reviewCall } from '../src/review.ts';
const id = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const contracts = { registry: { contractId: id(1) }, trigger: { contractId: id(2) }, vault: { contractId: id(3) }, verifier: { contractId: id(4) } };
const asset = { contractId: id(9), symbol: 'TUSDC', decimals: 7 };
const owner = Keypair.random().publicKey();
const u64 = (n: number) => nativeToScVal(BigInt(n), { type: 'u64' });
const addr = (a: string) => new Address(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });

test('a check-in lists one call to the trigger and nothing else', () => {
  const r = reviewCall({ contract: contracts.trigger.contractId, method: 'check_in', args: [u64(7)], contracts });
  assert.equal(r.ok, true); assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].contractName, 'trigger'); assert.deepEqual(r.calls[0].lines, ['plan_id: 7']);
});
test('a deposit lists the vault call AND the token transfer it performs inside the vault', () => {
  const r = reviewCall({ contract: contracts.vault.contractId, method: 'deposit', args: [u64(7), addr(owner), i128(15_000_000n)], contracts, asset });
  assert.equal(r.ok, true); assert.equal(r.calls.length, 2);
  assert.equal(r.calls[1].fn, 'transfer'); assert.equal(r.calls[1].contract, asset.contractId);
  assert.match(r.calls[1].lines.join('|'), /amount: 1[.,]5 TUSDC/); assert.match(r.calls[1].lines.join('|'), /Colofon/);
});
test('a deposit without the plan asset is flagged, since its transfer cannot be reviewed', () => {
  const r = reviewCall({ contract: contracts.vault.contractId, method: 'deposit', args: [u64(7), addr(owner), i128(1n)], contracts });
  assert.equal(r.ok, false); assert.match(r.problems.join(' '), /ativo|asset/);
});
test('a call to a contract that is not Colofon is refused', () => {
  const r = reviewCall({ contract: id(77), method: 'check_in', args: [u64(1)], contracts });
  assert.equal(r.ok, false); assert.match(r.problems[0], /não é do Colofon|not a Colofon contract/);
});
test('a deposit aimed at the asset itself, or an unknown function, is refused', () => {
  assert.equal(reviewCall({ contract: asset.contractId, method: 'deposit', args: [u64(1), addr(owner), i128(1n)], contracts: { ...contracts, asset: { contractId: asset.contractId } }, asset }).ok, false);
  assert.equal(reviewCall({ contract: contracts.vault.contractId, method: 'drain', args: [], contracts }).ok, false);
});
test('a wrong argument count is flagged and a proof is never printed in full', () => {
  assert.equal(reviewCall({ contract: contracts.trigger.contractId, method: 'check_in', args: [], contracts }).ok, false);
  assert.equal(describeArg('proof', new Uint8Array(256)), '256 bytes');
  assert.equal(describeArg('bps', 2500), '25%');
});
