import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, scValToNative, StrKey } from '@stellar/stellar-sdk';
import { validAccount, validClassicAccount, isSmartAccount, guardiansIssue, periodsIssue, quorumIssue, configScVal, depositArgs, hashArg, validateCreate, type CreateInput } from '../src/config.ts';
const owner = Keypair.random().publicKey();
const guardian = Keypair.random().publicKey();
const trust = Keypair.random().publicKey();
const asset = StrKey.encodeContract(new Uint8Array(32).fill(1));
const input = (): CreateInput => ({ asset, value: '1000,1234567', guardians: [guardian], threshold: 1, inactivity: 90, grace: 30, challenge: 14, trust: '', mode: 'Designated' });
test('estate config serializes the exact contract fields and day-to-second conversion', () => {
  const i = input(); validateCreate(i, owner);
  const c = scValToNative(configScVal(i));
  assert.deepEqual(c.destination, ['Designated']); assert.equal(c.asset, asset);
  assert.deepEqual(c.guardians, [guardian]); assert.equal(c.threshold, 1);
  assert.equal(c.inactivity_secs, 7776000n); assert.equal(c.grace_secs, 2592000n);
  assert.equal(c.challenge_secs, 1209600n); assert.equal(c.claim_window_secs, 31536000n);
  assert.deepEqual(Object.keys(c).sort(), ['asset', 'challenge_secs', 'claim_window_secs', 'destination', 'grace_secs', 'guardians', 'inactivity_secs', 'threshold']);
});
test('trust config fixes the intended recipient inside the destination enum', () => {
  const i = { ...input(), mode: 'Trust' as const, trust };
  validateCreate(i, owner); assert.deepEqual(scValToNative(configScVal(i)).destination, ['Trust', trust]);
});
test('invalid guardian sets, periods, thresholds and trust accounts cannot be created', () => {
  for (const patch of [{ guardians: [] }, { guardians: [owner] }, { guardians: [guardian, guardian] }, { threshold: 2 }, { threshold: 0 }, { inactivity: 0 }, { grace: 1.5 }, { mode: 'Trust' as const, trust: 'invalid' }]) {
    assert.throws(() => validateCreate({ ...input(), ...patch }, owner));
  }
});
test('deposit preserves full u64 plan ID, exact i128 amount and source account', () => {
  const args = depositArgs('18446744073709551615', owner, '1000,1234567', 7).map(scValToNative);
  assert.deepEqual(args, [18446744073709551615n, owner, 10001234567n]);
});
test('document hashes are encoded as bytes, never strings or a document upload', () => {
  const digest = new Uint8Array(32).fill(7);
  assert.deepEqual(Array.from(scValToNative(hashArg(digest))), Array.from(digest));
});
test('field checks flag impossible values before anything is submitted', () => {
  assert.ok(periodsIssue([90, -5, 14])); assert.equal(periodsIssue([90, 30, 14]), null);
  assert.ok(quorumIssue(5, 1)); assert.equal(quorumIssue(1, 1), null);
  assert.ok(guardiansIssue(['GABC'], owner)); assert.equal(guardiansIssue([guardian], owner), null);
});

test('notice message matches the keeper text exactly', async () => {
  const { contactMessage } = await import('../src/notices.ts');
  assert.equal(contactMessage(7, 'GABC', 'a@b.co', 1800000000), 'Colofon notices v1\nplan: 7\naddress: GABC\nemail: a@b.co\nsigned_at: 1800000000');
});

test('assetIssue tells an account address from a contract address', async () => {
  const { assetIssue } = await import('../src/config.ts');
  const { Asset, Networks, Keypair } = await import('@stellar/stellar-sdk');
  assert.equal(assetIssue(''), null);
  assert.equal(assetIssue(Asset.native().contractId(Networks.TESTNET)), null);
  assert.match(assetIssue(Keypair.random().publicKey())!, /conta|account/);
  assert.match(assetIssue('C123')!, /inválido|Invalid/);
});

test('a smart account (C...) is a valid person address, but only a G account is a classic account', () => {
  assert.equal(validAccount(owner), true); assert.equal(validAccount(asset), true); assert.equal(validAccount('GNOPE'), false);
  assert.equal(validClassicAccount(asset), false); assert.equal(isSmartAccount(asset), true); assert.equal(isSmartAccount(owner), false);
  const i = input(); i.guardians = [asset]; assert.doesNotThrow(() => validateCreate(i, owner));
});
