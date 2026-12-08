import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountWallets, emptyProfile, linkWallet, loadProfile, MAX_WALLETS, PROFILE_KEY, saveProfile, unlinkWallet } from '../src/profile.ts';

const A = 'G' + 'A'.repeat(55), B = 'G' + 'B'.repeat(55);
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };

test('links several wallets, rejects duplicates and invalid addresses', () => {
  let p = emptyProfile();
  const a = linkWallet(p, A); assert.ok(a.ok); p = a.profile;
  const b = linkWallet(p, B); assert.ok(b.ok); p = b.profile;
  assert.deepEqual(p.wallets, [A, B]);
  assert.deepEqual(linkWallet(p, A), { ok: false, reason: 'duplicate' });
  assert.deepEqual(linkWallet(p, 'GNOPE'), { ok: false, reason: 'invalid' });
  assert.deepEqual(linkWallet(p, 'C' + 'A'.repeat(54)), { ok: false, reason: 'invalid' }); // a smart account (C...) is valid since passkey accounts exist; a malformed one is not
});
test('wallet limit', () => {
  let p = emptyProfile();
  for (let i = 0; i < MAX_WALLETS; i++) { const r = linkWallet(p, 'G' + String.fromCharCode(65 + i).repeat(55)); assert.ok(r.ok); p = r.profile; }
  assert.deepEqual(linkWallet(p, 'G' + 'Z'.repeat(55)), { ok: false, reason: 'limit' });
});
test('unlink keeps the passkey and the other wallets', () => {
  const p = unlinkWallet({ v: 1, wallets: [A, B], credentialId: 'abc' }, A);
  assert.deepEqual(p, { v: 1, wallets: [B], credentialId: 'abc' });
});
test('round trip through storage; corrupt or tampered data falls back to empty', () => {
  const s = mem();
  saveProfile(s, { v: 1, wallets: [A], credentialId: 'abc_-9' });
  assert.deepEqual(loadProfile(s), { v: 1, wallets: [A], credentialId: 'abc_-9' });
  s.setItem(PROFILE_KEY, '{not json'); assert.deepEqual(loadProfile(s), emptyProfile());
  s.setItem(PROFILE_KEY, JSON.stringify({ v: 1, wallets: [A, 'x', 5, A], credentialId: '<script>' }));
  assert.deepEqual(loadProfile(s), { v: 1, wallets: [A] });
});
test('account wallets = linked + connected, without duplicates', () => {
  assert.deepEqual(accountWallets({ v: 1, wallets: [A] }, B), [A, B]);
  assert.deepEqual(accountWallets({ v: 1, wallets: [A] }, A), [A]);
  assert.deepEqual(accountWallets({ v: 1, wallets: [A] }, ''), [A]);
});

test('a smart account (C...) can be linked, a malformed address still cannot', () => {
  const c = 'C' + 'A'.repeat(55);
  const r = linkWallet(emptyProfile(), c); assert.equal(r.ok, true);
  assert.equal(linkWallet(emptyProfile(), 'C' + 'A'.repeat(54)).ok, false);
  assert.equal(linkWallet(emptyProfile(), 'X' + 'A'.repeat(55)).ok, false);
});
