import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addHeirPlan, candidates, entriesFor, heirPlans, removeHeirPlan, type PlanDetail } from '../src/account.ts';

const NOW = 1_800_000_000, DAY = 86400;
const d = (id: number, owner: string, over: Partial<PlanDetail['status']> = {}, guardians = ['GA', 'GB']): PlanDetail => ({
  plan_id: id, owner, config: { guardians, threshold: 2, inactivity_secs: String(90 * DAY), grace_secs: String(30 * DAY) },
  status: { state: 0, last_check_in: String(NOW - 10 * DAY), grace_started: '0', confirmations: [], ...over },
});

test('candidates: own plans first, then open ones of others, newest first, capped', () => {
  const rows = [{ plan_id: 1, owner: 'GX', closed: 0 }, { plan_id: 2, owner: 'ME', closed: 1 }, { plan_id: 3, owner: 'GY', closed: 1 }, { plan_id: 4, owner: 'GZ', closed: 0 }];
  assert.deepEqual(candidates(rows, 'ME'), [2, 4, 1]);
  assert.deepEqual(candidates(rows, 'ME', 2), [2, 4]);
});

test('an owner is warned when the check-in is close, and again in grace', () => {
  assert.equal(entriesFor([d(1, 'ME')], 'ME', NOW)[0].action, null);
  assert.equal(entriesFor([d(1, 'ME', { last_check_in: String(NOW - 80 * DAY) })], 'ME', NOW)[0].action, 'check_in_soon');
  assert.equal(entriesFor([d(1, 'ME', { state: 1, grace_started: String(NOW - DAY) })], 'ME', NOW)[0].action, 'grace');
});

test('a guardian is asked to act only in grace and only until they confirmed', () => {
  const grace = { state: 1, grace_started: String(NOW - DAY) };
  assert.equal(entriesFor([d(1, 'O', {}, ['GA'])], 'GA', NOW)[0].action, null);
  assert.equal(entriesFor([d(1, 'O', grace, ['GA'])], 'GA', NOW)[0].action, 'confirm');
  assert.equal(entriesFor([d(1, 'O', { ...grace, confirmations: ['GA'] }, ['GA'])], 'GA', NOW)[0].action, null);
});

test('plans of other wallets never appear, and urgent ones come first', () => {
  const list = entriesFor([d(1, 'X', {}, ['Y']), d(2, 'ME'), d(3, 'ME', { state: 1, grace_started: String(NOW) })], 'ME', NOW);
  assert.deepEqual(list.map((e) => e.id), [3, 2]);
  assert.equal(list[0].role, 'owner');
});

test('heir list is per wallet, deduplicated and tolerates junk', () => {
  const mem: Record<string, string> = {};
  const store = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; } };
  addHeirPlan(store, 'W1', '12'); addHeirPlan(store, 'W1', '12'); addHeirPlan(store, 'W1', '7');
  assert.deepEqual(heirPlans(store, 'W1'), ['12', '7']);
  assert.deepEqual(heirPlans(store, 'W2'), []);
  assert.deepEqual(removeHeirPlan(store, 'W1', '12'), ['7']);
  mem['colofon:heir-plans:W3'] = '["../x", 5, "9"]';
  assert.deepEqual(heirPlans(store, 'W3'), ['5', '9']);
  mem['colofon:heir-plans:W4'] = 'not json';
  assert.deepEqual(heirPlans(store, 'W4'), []);
});

import { findLastId, toDetail } from '../src/account.ts';
test('findLastId finds the newest plan by probing, with few reads', async () => {
  for (const last of [0, 1, 2, 3, 7, 8, 100, 1000]) {
    let reads = 0;
    const found = await findLastId(async (id) => { reads++; return id <= last; });
    assert.equal(found, last);
    assert.ok(reads <= 2 * Math.ceil(Math.log2(last + 2)) + 2, `${last}: ${reads} reads`);
  }
});
test('toDetail turns chain values into the keeper JSON shape', () => {
  const d = toDetail(5, { owner: 'O', config: { guardians: ['G'], threshold: 1, inactivity_secs: 10n, grace_secs: 5n } }, { state: 1, last_check_in: 3n, grace_started: 4n, confirmations: [] });
  assert.deepEqual(d.config, { guardians: ['G'], threshold: 1, inactivity_secs: '10', grace_secs: '5' });
  assert.equal(d.status.last_check_in, '3');
});

import { groupEntries } from '../src/account.ts';
test('a wallet that is owner and guardian of one plan gets a single card with both roles', () => {
  const list = groupEntries(entriesFor([d(1, 'ME', { state: 1, grace_started: String(NOW) }, ['ME', 'GB']), d(2, 'ME')], 'ME', NOW));
  assert.equal(list.length, 2);
  assert.deepEqual(list[0].roles.sort(), ['guardian', 'owner']);
  assert.equal(list[0].ownerAction, 'grace');
  assert.equal(list[0].id, 1);
});

import { readDetails } from '../src/account.ts';
test('partial reads retain known plans and never certify a failed or capped search', async () => {
  const read = async (id: number) => {
    if (id === 2) throw new Error('offline');
    return d(id, 'ME');
  };
  assert.deepEqual(await readDetails([1, 2], 2, read), { details: [d(1, 'ME')], partial: true });
  assert.deepEqual(await readDetails([2], 1, read), { details: [], partial: true });
  assert.deepEqual(await readDetails([1, 3], 1, read), { details: [d(1, 'ME')], partial: true });
  assert.deepEqual(await readDetails([1], 1, read), { details: [d(1, 'ME')], partial: false });
});
test('guardian review and owner check-in use their own roles across linked wallets', () => {
  const details = [d(3, 'OWNER', { state: 1, grace_started: String(NOW) })];
  for (const wallets of [['GA', 'OWNER'], ['OWNER', 'GA']]) {
    const [group] = groupEntries(wallets.flatMap(w => entriesFor(details, w, NOW)));
    assert.equal(group.ownerWallet, 'OWNER');
    assert.equal(group.guardianPending, true);
    assert.equal(group.ownerAction, 'grace');
  }
});
