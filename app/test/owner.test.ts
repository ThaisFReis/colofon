import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, scValToNative, StrKey } from '@stellar/stellar-sdk';
import { assertOwnerAction, assertUnchangedPlan, closingWord, configFingerprint, displayPeriod, editDraft, editedConfig, ownerAmount, ownerBlock, periodSeconds, revokeArgs, updateArgs, withdrawArgs } from '../src/owner.ts';
import { setLang } from '../src/i18n.ts';
import type { Snapshot } from '../src/domain.ts';
const owner = Keypair.random().publicKey(), guardian = Keypair.random().publicKey(), other = Keypair.random().publicKey();
const base = (): Snapshot => ({ id: '18446744073709551615', plan: { owner, config: { asset: StrKey.encodeContract(new Uint8Array(32).fill(1)), destination: ['Designated'], guardians: [guardian], threshold: 1, inactivity_secs: 91n, grace_secs: 120n, challenge_secs: 181n, claim_window_secs: 31536000n } }, status: { state: 0, last_check_in: 100n, grace_started: 0n, confirmations: [] }, vault: { balance: 10000000000n, frozen: 0n, paid: 0n, released: false, released_at: 0n, swept: false }, proposal: null, estate: null, asset: { symbol: 'TUSDC', decimals: 7 }, at: 0 });
test('all owner mutations reject missing or wrong wallets before constructing a transaction', () => {
  for (const action of ['deposit', 'withdraw', 'update_plan', 'revoke'] as const) {
    for (const wallet of ['', other]) assert.throws(() => assertOwnerAction(base(), wallet, action));
  }
});
test('withdrawals are blocked in grace but available after revocation until release', () => {
  const s = base(); assert.equal(ownerBlock(s, owner, 'withdraw'), null);
  s.status.state = 1; assert.match(ownerBlock(s, owner, 'withdraw')!, /sinal de vida/);
  assert.equal(ownerBlock(s, owner, 'revoke'), null);
  s.status.state = 3; assert.equal(ownerBlock(s, owner, 'withdraw'), null);
  for (const action of ['deposit', 'update_plan', 'revoke'] as const) assert.ok(ownerBlock(s, owner, action));
  s.vault.released = true; assert.ok(ownerBlock(s, owner, 'withdraw'));
});
test('executed plans reject every owner mutation even if a stale balance exists', () => {
  const s = base(); s.status.state = 2;
  for (const action of ['deposit', 'withdraw', 'update_plan', 'revoke'] as const) assert.ok(ownerBlock(s, owner, action));
});
test('withdrawal arguments contain exact u64/i128 and no editable destination', () => {
  const args = withdrawArgs(base(), owner, '1000').map(scValToNative);
  assert.deepEqual(args, [18446744073709551615n, 10000000000n]);
  for (const value of ['1000,0000001', '-1', '0']) assert.throws(() => withdrawArgs(base(), owner, value));
});
test('owner amount input rejects ambiguous thousands separators in both languages', () => {
  assert.throws(() => ownerAmount('1.000', 7)); assert.equal(ownerAmount('1000,12', 7), 10001200000n);
  setLang('en'); try { assert.throws(() => ownerAmount('1,000', 7)); assert.equal(ownerAmount('1000.12', 7), 10001200000n); } finally { setLang('pt'); }
});
test('editing preserves exact seconds and asset for short testnet plans', () => {
  const s = base(); const draft = editDraft(s.plan.config);
  assert.deepEqual(draft.periods.inactivity_secs, { value: '91', unit: 'seconds' });
  assert.deepEqual(draft.periods.grace_secs, { value: '2', unit: 'minutes' });
  const config = editedConfig(s, draft, owner); assert.equal(configFingerprint(config), configFingerprint(s.plan.config));
  const args = updateArgs(s, draft, owner).map(scValToNative);
  assert.equal(args[0], 18446744073709551615n); assert.equal(args[1].asset, s.plan.config.asset);
  assert.equal(args[1].grace_secs, 120n); assert.equal(args[1].challenge_secs, 181n);
});
test('editing guards and deadlines encodes the new config while preserving untouched values', () => {
  const s = base(), draft = editDraft(s.plan.config); draft.guardians.push(other); draft.threshold = 2;
  draft.periods.inactivity_secs = { value: '90', unit: 'days' };
  const c = scValToNative(updateArgs(s, draft, owner)[1]);
  assert.deepEqual(c.guardians, [guardian, other]); assert.equal(c.threshold, 2); assert.equal(c.inactivity_secs, 7776000n); assert.equal(c.claim_window_secs, 31536000n);
});
test('invalid guardian sets, quorums and periods block editing', () => {
  for (const patch of [{ guardians: [owner] }, { guardians: [guardian, guardian] }, { guardians: [] }, { threshold: 0 }, { threshold: 2 }]) {
    assert.throws(() => editedConfig(base(), { ...editDraft(base().plan.config), ...patch }, owner));
  }
  for (const value of ['0', '-1', '1.5', '18446744073709551616']) assert.throws(() => periodSeconds({ value, unit: 'seconds' }));
  assert.equal(periodSeconds(displayPeriod(18446744073709551615n)), 18446744073709551615n);
  assert.throws(() => periodSeconds({ value: '18446744073709551615', unit: 'days' }));
});
test('edit is active-only and stale plan settings must be reviewed again', () => {
  const s = base(), fresh = base(); fresh.id = s.id;
  assert.doesNotThrow(() => assertUnchangedPlan(s, fresh)); fresh.plan.config.guardians = [other];
  assert.throws(() => assertUnchangedPlan(s, fresh), /plano mudou/);
  s.status.state = 1; assert.throws(() => editedConfig(s, editDraft(s.plan.config), owner));
});
test('private roots are preserved exactly and replacement requires new materials', () => {
  const s = base(); const root = 42925207953979647810188164917899358618144698111043838065710452042888936261259n;
  s.plan.config.destination = ['Heirs', root]; const draft = editDraft(s.plan.config);
  assert.deepEqual(scValToNative(updateArgs(s, draft, owner)[1]).destination, ['Heirs', root]);
  draft.replacementRoot = '123'; assert.throws(() => editedConfig(s, draft, owner), /novos kits/);
  draft.materialsReady = true; assert.deepEqual(scValToNative(updateArgs(s, draft, owner)[1]).destination, ['Heirs', 123n]);
  for (const value of ['0', '-1', '0x7b', '52435875175126190479447740508185965837690552500527637822603658699938581184513']) { draft.replacementRoot = value; assert.throws(() => editedConfig(s, draft, owner)); }
});
test('estate and trust editing requires a valid fixed account and keeps the asset', () => {
  const s = base(), draft = editDraft(s.plan.config); draft.mode = 'Trust'; draft.trust = other;
  assert.deepEqual(editedConfig(s, draft, owner).destination, ['Trust', other]);
  draft.trust = ''; assert.throws(() => editedConfig(s, draft, owner));
});
test('closing needs the exact localized word and does not contain a withdrawal', () => {
  for (const word of ['', 'encerrar', ' ENCERRAR ', 'CLOSE']) assert.throws(() => revokeArgs(base(), owner, word));
  assert.deepEqual(revokeArgs(base(), owner, closingWord()).map(scValToNative), [18446744073709551615n]);
  setLang('en'); try { assert.equal(closingWord(), 'CLOSE'); assert.throws(() => revokeArgs(base(), owner, 'ENCERRAR')); assert.equal(revokeArgs(base(), owner, 'CLOSE').length, 1); } finally { setLang('pt'); }
});
