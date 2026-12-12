// HTML rendering checks; they do not replace interaction or visual browser QA.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReviewPanel, VaultManage, EditPlan, ClosePlan, OwnerLinks, PlanSummary, Owner, Guardian, Estate, Receive, Heir, Create, mayOpen, setLang } from '../.qa/main.js';
const base = () => ({ id: '12', plan: { owner: 'GOWNER', config: { asset: 'CASSET', destination: ['Designated'], guardians: ['GA', 'GB', 'GC'], threshold: 2, inactivity_secs: 7776000n, grace_secs: 2592000n, challenge_secs: 1209600n, claim_window_secs: 31536000n } }, status: { state: 0, last_check_in: 1796342400n, grace_started: 1796342400n, confirmations: [] }, vault: { balance: 10000000000n, frozen: 0n, paid: 0n, released: false, released_at: 0n, swept: false }, proposal: null, estate: null, asset: { symbol: 'TUSDC', decimals: 7 }, at: 1796342400000 });
const action = async () => { throw new Error('SSR must not send a transaction'); };
const render = (Screen, data, wallet = '', extras = {}) => renderToStaticMarkup(createElement(Screen, { data, wallet, disabled: false, action, ...extras }));
test('T3 shows public amounts and states without exposing a private root or an heir list', () => {
  const s = base(); s.plan.config.destination = ['Heirs', 987654321n];
  const html = render(PlanSummary, s); assert.match(html, /1\.000/); assert.match(html, /TUSDC/); assert.match(html, /aria-current="step"/); assert.ok(!html.includes('987654321'));
});
test('T4 check-in is available only for the owner, is distinct during grace, and disappears after execution', () => {
  const s = base(); assert.match(render(Owner, s), /disabled=""/);
  const owner = render(Owner, s, 'GOWNER'); assert.match(owner, /Estou aqui \(sinal de vida\)/); assert.doesNotMatch(owner, /<button disabled="">Estou aqui/);
  s.status.state = 1; const grace = render(Owner, s, 'GOWNER'); assert.match(grace, /cancelar o prazo de espera/); assert.match(grace, /grace-number/);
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
  assert.match(html, /duas assinaturas/); assert.match(html, /Conta do espólio/); assert.match(html, /Conecte a carteira/); assert.match(html, /checked=""/);
});
test('the heir builds the proof from the kit in the page, with no terminal step and no secret in the markup', () => {
  const s = base(); s.plan.config.destination = ['Heirs', 987654321n];
  s.status.state = 2; s.vault.released = true; s.vault.frozen = s.vault.balance;
  for (const lang of ['pt', 'en']) {
    setLang(lang);
    const html = render(Heir, s, 'GHEIR', { run: action, progress: action });
    assert.match(html, /id="heir-kit" type="file"/);
    assert.match(html, /id="heir-kit-text"/);
    assert.doesNotMatch(html, /terminal|Node\.js|npm |prove\.mjs|ajudante técnico|technical helper/i);
    assert.ok(!html.includes('987654321'));
  }
  setLang('pt');
});
test('T15 opens only for an executed private plan, and T18 sweeps only after the window with a designated estate', () => {
  const s = base();
  assert.match(render(Heir, s, '', { run: action, progress: action }), /não tem partes privadas/);
  s.plan.config.destination = ['Heirs', 987654321n];
  assert.match(render(Heir, s, '', { run: action, progress: action }), /só abre depois/);
  s.status.state = 2; s.vault.released = true; s.vault.frozen = s.vault.balance; s.vault.released_at = BigInt(Math.floor(Date.now() / 1000));
  const open = render(Heir, s, 'GHEIR', { run: action, progress: action });
  assert.match(open, /<button disabled="">Conferir prova/); assert.ok(!open.includes('987654321'));
  assert.match(render(Receive, s), /<button disabled="">Enviar o restante ao espólio/);
  s.vault.released_at = 1n;
  assert.match(render(Receive, s), /designarem a conta do espólio/);
  s.estate = ['GESTATE', new Uint8Array(32)];
  assert.match(render(Receive, s), /<button>Enviar o restante ao espólio/);
  s.vault.swept = true; s.vault.paid = s.vault.frozen; s.vault.balance = 0n;
  assert.match(render(Receive, s), /já foi enviado ao espólio/);
});
test('every screen renders in English with no Portuguese left behind', () => {
  globalThis.localStorage = { getItem: () => null };
  setLang('en');
  try {
    const s = base();
    const html = [render(PlanSummary, s), render(Owner, s, 'GOWNER')];
    s.status.state = 1; html.push(render(Owner, s), render(Guardian, s, 'GA', { designate: action }));
    s.status.state = 2; s.vault.released = true; s.vault.frozen = s.vault.balance;
    s.proposal = { account: 'GESTATE', doc_hash: new Uint8Array(32).fill(7), approvals: ['GA'], ready_at: 0n };
    html.push(render(PlanSummary, s), render(Estate, s, 'GB'), render(Receive, s), render(Heir, s, '', { run: action, progress: action }));
    s.plan.config.destination = ['Heirs', 1n]; s.vault.released_at = 1n;
    html.push(render(PlanSummary, s), render(Receive, s), render(Heir, s, 'GHEIR', { run: action, progress: action }));
    html.push(renderToStaticMarkup(createElement(Create, { wallet: '', disabled: false, run: action, call: action, progress: action, complete: action })));
    const text = html.join(' ').replace(/<[^>]*>/g, ' ').replace(/#tela=[\w&;=-]+/g, ' ');
    assert.match(text, /two signatures/);
    assert.doesNotMatch(text, /[ãõçáéíóúâêô]|\b(plano|conta|cofre|herdeiros?|titular|prazo|espólio|não|você|de|da|com|para|que)\b/i);
  } finally { setLang('pt'); }
});


test('T7 shows deposit and withdrawal, fixes the destination and permits withdrawal after revocation', () => {
  const s = base(); const active = render(VaultManage, s, 'GOWNER');
  assert.match(active, /Depositar/); assert.match(active, /Sacar/); assert.match(active, /GOWNER/);
  s.status.state = 3; const closed = render(VaultManage, s, 'GOWNER');
  assert.match(closed, /O cofre paga à conta do titular/);
  assert.match(closed, /Sacar para minha conta/);
  assert.doesNotMatch(closed, /name="destination"/);
  assert.match(render(VaultManage, s, 'OTHER'), /não é titular/);
});
test('T8 denies non-owners and inactive plans, with the asset immutable', () => {
  const s = base(); assert.match(render(EditPlan, s, 'OTHER'), /não é titular/);
  assert.doesNotMatch(render(EditPlan, s, 'OTHER'), /<form/);
  s.status.state = 1; assert.match(render(EditPlan, s, 'GOWNER'), /só pode ser editado enquanto estiver ativo/);
});
test('T9 asks for a typed word and closure and withdrawal stay separate', () => {
  const s = base(); const html = render(ClosePlan, s, 'GOWNER', { withdraw: action });
  assert.match(html, /ENCERRAR/); assert.match(html, /class="danger" disabled=""/);
  assert.match(html, /operações separadas/);
  s.status.state = 3; const closed = render(ClosePlan, s, 'GOWNER', { withdraw: action });
  assert.match(closed, /Sacar saldo do cofre/); assert.doesNotMatch(closed, /close-word/);
});
test('owner navigation offers withdrawal on a revoked plan while edit and closure are disabled', () => {
  const s = base(); s.status.state = 3;
  const html = render(OwnerLinks, s, '', { navigate: action });
  assert.match(html, /<button class="secondary">Depositar e sacar/);
  assert.match(html, /<button class="secondary" disabled="">Editar plano/);
});
test('the new owner screens have English copy including locked and closed states', () => {
  setLang('en'); try {
    const s = base(); const html = [render(VaultManage, s, 'GOWNER'), render(EditPlan, s, 'OTHER'), render(ClosePlan, s, 'GOWNER', { withdraw: action })];
    s.status.state = 3; html.push(render(ClosePlan, s, 'GOWNER', { withdraw: action }));
    const text = html.join(' ').replace(/<[^>]*>/g, ' ').replace(/#tela=[\w&;=-]+/g, ' ');
    assert.match(text, /CLOSE/); assert.doesNotMatch(text, /[ãõçáéíóúâêô]|\b(plano|cofre|titular|prazo|espólio|não|você|para)\b/i);
  } finally { setLang('pt'); }
});

test('T8 renders the editable owner form in both languages with exact sub-day periods', () => {
  const s = base(); s.plan.config.inactivity_secs = 91n; s.plan.config.grace_secs = 120n;
  const html = render(EditPlan, s, 'GOWNER');
  assert.match(html, /Revisar alterações/); assert.match(html, /value="91"/); assert.match(html, /Ativo fixo/);
  assert.doesNotMatch(html, /id="asset"/);
  s.plan.config.destination = ['Heirs', 123n];
  assert.match(render(EditPlan, s, 'GOWNER'), /Gerei e entreguei|Nova raiz pública/);
  setLang('en'); try {
    const text = render(EditPlan, s, 'GOWNER').replace(/<[^>]*>/g, ' ');
    assert.match(text, /Review changes/); assert.match(text, /New public list root/);
    assert.doesNotMatch(text, /[ãõçáéíóúâêô]|\b(plano|cofre|titular|prazo|espólio|não|você|para)\b/i);
  } finally { setLang('pt'); }
});
test('a settled designation offers no forms, and an expired grace period is described in the past', () => {
  const s = base(); s.status.state = 2; s.proposal = { account: 'GESTATE', doc_hash: new Uint8Array(32), approvals: ['GA', 'GB'], ready_at: 1n };
  s.estate = ['GESTATE', new Uint8Array(32)];
  const html = render(Estate, s, 'GA'); assert.match(html, /GESTATE/); assert.doesNotMatch(html, /document-file|estate-account|Contestar proposta/);
  assert.match(render(Guardian, s, 'GA', { designate: action }), /Ver a designação/);
  s.status.state = 1; s.status.grace_started = 1n; assert.match(render(Guardian, s, 'GA', { designate: action }), /prazo de espera terminou em/);
});
test('a fully paid private plan shows the closing message and no claim form', () => {
  const s = base(); s.status.state = 2; s.plan.config.destination = ['Heirs', 1n]; s.vault.released = true; s.vault.frozen = 100n; s.vault.paid = 100n; s.vault.balance = 0n;
  const html = render(Heir, s, '', { run: action, progress: action });
  assert.match(html, /Não há mais partes/); assert.doesNotMatch(html, /proof-files/);
});
test('T20 my account asks for a wallet, never for a password or recovery phrase', async () => {
  const { Account } = await import('../.qa/main.js');
  const html = renderToStaticMarkup(createElement(Account, { locked: false, unlock: () => {}, wallet: '', wallets: [], profile: { v: 1, wallets: [] }, setProfile: () => {}, connect: () => {}, open: () => {}, disabled: false }));
  assert.match(html, /Conectar carteira/); assert.match(html, /nunca aqui/); assert.doesNotMatch(html, /type="password"/);
});

test('T21 a locked account hides the linked wallets until the passkey is verified', async () => {
  const { Account } = await import('../.qa/main.js');
  const A = 'G' + 'A'.repeat(55);
  const base = { unlock: () => {}, wallet: A, wallets: [A], setProfile: () => {}, connect: () => {}, open: () => {}, disabled: false };
  const locked = renderToStaticMarkup(createElement(Account, { ...base, locked: true, profile: { v: 1, wallets: [A], credentialId: 'abc' } }));
  assert.match(locked, /Desbloquear com passkey/); assert.doesNotMatch(locked, /Desvincular/);
  const open = renderToStaticMarkup(createElement(Account, { ...base, locked: false, profile: { v: 1, wallets: [A], credentialId: 'abc' } }));
  assert.match(open, /Desvincular/); assert.match(open, /Passkey ativa|Passkey active|passkey/i);
});

test('T22 create starts with 3 guardians and quorum 2, a visible pre-create notice and XLM as the default asset', () => {
  const action = async () => {};
  const html = renderToStaticMarkup(createElement(Create, { wallet: '', disabled: false, run: action, call: action, progress: action, complete: action }));
  assert.match(html, /Guardião 3/); assert.doesNotMatch(html, /Guardião 4/);
  assert.match(html, /name="threshold"|id="threshold"[^>]*value="2"/);
  assert.match(html, /Antes de criar, saiba/); assert.match(html, /não substitui testamento/);
  assert.match(html, /XLM de teste \(padrão/); assert.doesNotMatch(html, /id="asset"/, 'the contract field is hidden until "another asset" is chosen');
});
test('T23 shows every call a transaction will authorize before the wallet prompt, and blocks on a problem', () => {
  const call = (contractName, fn, lines) => ({ contract: 'C', contractName, fn, lines });
  const ok = renderToStaticMarkup(createElement(ReviewPanel, { review: { ok: true, problems: [], calls: [call('vault', 'deposit', ['plan_id: 7', 'amount: 1,5 TUSDC']), call('TUSDC (ativo do plano)', 'transfer', ['to: cofre do Colofon'])] } }));
  assert.match(ok, /O que você vai autorizar/); assert.match(ok, /<code>deposit<\/code>/); assert.match(ok, /<code>transfer<\/code>/); assert.doesNotMatch(ok, /role="alert"/);
  const bad = renderToStaticMarkup(createElement(ReviewPanel, { review: { ok: false, problems: ['O contrato CXXXXX… não é do Colofon. Nada será assinado.'], calls: [call('CXXXXX…', 'check_in', [])] } }));
  assert.match(bad, /notice review-panel error/); assert.match(bad, /role="alert"/);
  assert.equal(renderToStaticMarkup(createElement(ReviewPanel, { review: null })), '');
});

test('plan state and balance open only for the owner and the guardians; the heir screen needs no plan summary', () => {
  const s = base();
  assert.equal(mayOpen(s, '', 'publico'), false); assert.equal(mayOpen(s, 'GRANDOM', 'publico'), false);
  for (const view of ['publico', 'titular', 'confirmar', 'cofre', 'editar', 'encerrar', 'designar', 'receber']) { assert.equal(mayOpen(s, 'GOWNER', view), true); assert.equal(mayOpen(s, 'GB', view), true); assert.equal(mayOpen(s, 'GRANDOM', view), false); }
  s.estate = ['GESTATE', new Uint8Array(32)]; assert.equal(mayOpen(s, 'GESTATE', 'receber'), true); assert.equal(mayOpen(s, 'GESTATE', 'publico'), false);
  assert.equal(mayOpen(s, '', 'parte'), true);
});
