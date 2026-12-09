import test from 'node:test';
import assert from 'node:assert/strict';
import { checkKitFits, readKit } from '../src/kit.ts';
import { AppError, setLang } from '../src/i18n.ts';

setLang('en');
const kit = { type: 'heir-kit', network: 'testnet', registry: 'CREG', recipient: 'CHEIR', proof_input: { secret: '987654321', plan_id: '7', heirs_root: '1' } };
const envelope = `COLOFON - HEIR KIT\nPlan: 7\n\nThis page holds your secret.\n\n${JSON.stringify(kit, null, 2)}\n`;
const fits = { id: '7', registry: 'CREG', network: 'testnet' };

test('a printed envelope and the bare JSON both read as the same kit', () => {
  assert.deepEqual(readKit(envelope), kit);
  assert.deepEqual(readKit(JSON.stringify(kit)), kit);
});

test('files that are not a kit are refused without quoting their content', () => {
  for (const text of ['', 'hello', '{"type":"other"}', '{"type":"heir-kit"}', JSON.stringify({ ...kit, proof_input: {} }), JSON.stringify({ ...kit, recipient: 5 }), 'x'.repeat(70 * 1024)]) {
    assert.throws(() => readKit(text), (e: unknown) => e instanceof AppError && !String((e as Error).message).includes('987654321'));
  }
});

test('a sealed kit is not opened here and the message says what to do', () => {
  assert.throws(() => readKit(JSON.stringify({ format: 'colofon-seal-v1', data: 'x' })), /sealed/);
});

test('a kit from another plan, registry or network is stopped before any proof work', () => {
  checkKitFits(readKit(envelope), fits);
  assert.throws(() => checkKitFits(readKit(envelope), { ...fits, id: '8' }), /plan no\. 7, not plan no\. 8/);
  assert.throws(() => checkKitFits(readKit(envelope), { ...fits, registry: 'COTHER' }), /another registry or network/);
  assert.throws(() => checkKitFits(readKit(envelope), { ...fits, network: 'mainnet' }), /another registry or network/);
});

test('a numeric plan id in the kit matches the plan number', () => {
  checkKitFits({ ...kit, proof_input: { ...kit.proof_input, plan_id: 7 } }, fits);
});
