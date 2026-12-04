// HTML rendering checks; they do not replace interaction or visual browser QA.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PlanSummary, Owner, Guardian, Estate, Receive, Create } from '../.qa/main.js';
const base = () => ({ id: '12', plan: { owner: 'GOWNER', config: { asset: 'CASSET', destination: ['Designated'], guardians: ['GA', 'GB', 'GC'], threshold: 2, inactivity_secs: 7776000n, grace_secs: 2592000n, challenge_secs: 1209600n, claim_window_secs: 31536000n } }, status: { state: 0, last_check_in: 1796342400n, grace_started: 1796342400n, confirmations: [] }, vault: { balance: 10000000000n, frozen: 0n, paid: 0n, released: false, released_at: 0n, swept: false }, proposal: null, estate: null, asset: { symbol: 'TUSDC', decimals: 7 }, at: 1796342400000 });
const action = async () => { throw new Error('SSR must not send a transaction'); };
const render = (Screen, data, wallet = '', extras = {}) => renderToStaticMarkup(createElement(Screen, { data, wallet, disabled: false, action, ...extras }));
test('T3 shows public amounts and states without exposing a private root or an heir list', () => {
  const s = base(); s.plan.config.destination = ['Heirs', 987654321n];
  const html = render(PlanSummary, s); assert.match(html, /1\.000/); assert.match(html, /TUSDC/); assert.match(html, /aria-current="step"/); assert.ok(!html.includes('987654321'));
});
test('T4 check-in is available only for the owner, is distinct during grace, and disappears after execution', () => {
  const s = base(); assert.match(render(Owner, s), /disabled=""/);
  const owner = render(Owner, s, 'GOWNER'); assert.match(owner, /Estou aqui \(check-in\)/); assert.doesNotMatch(owner, /<button disabled="">Estou aqui/);
  s.status.state = 1; const grace = render(Owner, s, 'GOWNER'); assert.match(grace, /cancelar a carência/); assert.match(grace, /grace-number/);
  s.status.state = 2; const closed = render(Owner, s, 'GOWNER'); assert.match(closed, /modo de consulta/); assert.doesNotMatch(closed, /<button/);
});
test('T12 requires a guardian and explicit confirmation, with no death action outside grace', () => {
  const s = base(); s.status.state = 1;
  assert.match(render(Guardian, s, 'GA', { designate: action }), /class="danger" disabled=""/);
  assert.match(render(Guardian, s, 'OTHER', { designate: action }), /não é guardiã/);
  s.status.confirmations = ['GA']; assert.match(render(Guardian, s, 'GA', { designate: action }), /Sua confirmação está registrada/);
  s.status.state = 0; assert.doesNotMatch(render(Guardian, s, 'GA', { designate: action }), /Confirmar falecimento<\/button>/);
});
test('T13 cannot approve a proposal without checking its document and exposes the exact account and hash', () => {
  const s = base(); s.status.state = 2; s.proposal = { account: 'GESTATE', doc_hash: new Uint8Array(32).fill(7), approvals: ['GA'], ready_at: 0n };
  const html = render(Estate, s, 'GB'); assert.match(html, /GESTATE/); assert.match(html, new RegExp('07'.repeat(32)));
  assert.match(html, /<button disabled="">Aprovar esta conta e documento/);
  assert.match(html, /substitui a anterior e zera as aprovações/);
  s.estate = ['GESTATE', new Uint8Array(32).fill(7)]; assert.match(render(Estate, s, 'GB'), /designação já é definitiva/);
});
test('T18 gates payment on final designation, never redirects to the submitting wallet, and disables paid plans', () => {
  const s = base(); s.status.state = 2; s.vault.released = true; s.vault.frozen = s.vault.balance;
  assert.match(render(Receive, s), /<button disabled="">Receber no espólio/);
  s.estate = ['GESTATE', new Uint8Array(32)]; const ready = render(Receive, s); assert.match(ready, /GESTATE/); assert.match(ready, /<button>Receber no espólio/);
  s.vault.paid = s.vault.frozen; s.vault.balance = 0n; assert.match(render(Receive, s), /<button disabled="">Pagamento concluído/);
});
test('T5 starts with the estate destination and explains two separate signatures', () => {
  globalThis.localStorage = { getItem: () => null };
  const html = renderToStaticMarkup(createElement(Create, { wallet: '', disabled: false, run: action, call: action, progress: action, complete: action }));
  assert.match(html, /duas assinaturas/); assert.match(html, /Conta do espólio/); assert.match(html, /Conecte a Freighter/); assert.match(html, /checked=""/);
});
