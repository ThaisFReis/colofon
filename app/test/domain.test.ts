import test from 'node:test';
import assert from 'node:assert/strict';
import { toPlan, classicAsset, amount, money, nextStep, paid, planId, explain, type Snapshot } from '../src/domain.ts';
import { AppError, detectLang, setLang } from '../src/i18n.ts';
const base = (): Snapshot => ({ id: '12', plan: { owner: 'owner', config: { asset: 'asset', destination: ['Designated'], guardians: ['a', 'b', 'c'], threshold: 2, inactivity_secs: 90n, grace_secs: 30n, challenge_secs: 14n, claim_window_secs: 365n } }, status: { state: 0, last_check_in: 100n, grace_started: 0n, confirmations: [] }, vault: { balance: 1000n, frozen: 0n, paid: 0n, released: false, released_at: 0n, swept: false }, proposal: null, estate: null, asset: { symbol: 'TUSDC', decimals: 7 }, at: 0 });
test('amounts remain exact beyond Number precision and reject ambiguous input', () => {
  assert.equal(amount('1234567890123456789,1234567', 7), 12345678901234567891234567n);
  assert.equal(money(12345678901234567891234567n, 7), '1.234.567.890.123.456.789,1234567');
  for (const invalid of ['-1', '0', '1.000,50', '1e7', 'NaN', '0,00000001']) assert.throws(() => amount(invalid, 7));
});
test('plan IDs enforce u64 without Number truncation', () => {
  assert.equal(planId('18446744073709551615'), 18446744073709551615n);
  for (const invalid of ['0', '01', '-1', '1.5', '18446744073709551616']) assert.throws(() => planId(invalid));
});
test('active, overdue, grace with and without quorum have distinct next steps', () => {
  const s = base(); assert.match(nextStep(s, 150), /Próximo sinal de vida/); assert.match(nextStep(s, 191), /prazo do sinal de vida passou/);
  s.status.state = 1; s.status.grace_started = 200n; assert.match(nextStep(s, 215), /Faltam 2/);
  s.status.confirmations = ['a', 'removed']; assert.match(nextStep(s, 240), /Faltam 1/);
  s.status.confirmations = ['a', 'b']; assert.match(nextStep(s, 240), /Quórum atingido/);
});
test('executed does not mean paid and zero-balance plans are not labeled paid', () => {
  const s = base(); s.status.state = 2; s.vault.released = true; assert.equal(paid(s), false);
  assert.match(nextStep(s), /propor e aprovar/);
  s.proposal = { account: 'estate', doc_hash: new Uint8Array(32), approvals: ['a'], ready_at: 0n }; assert.match(nextStep(s), /1 de 2/);
  s.proposal.ready_at = 200n; assert.match(nextStep(s), /contestação/);
  s.estate = ['estate', new Uint8Array(32)]; assert.match(nextStep(s), /recebimento pode ser solicitado/);
  s.vault.frozen = 1000n; s.vault.paid = 1000n; assert.equal(paid(s), true); assert.match(nextStep(s), /pagamento.*concluído/);
});
test('revocation and private claims are not shown as estate payout eligibility', () => {
  const s = base(); s.status.state = 3; assert.match(nextStep(s), /encerrado/);
  s.status.state = 2; s.plan.config.destination = ['Heirs', 123n]; s.estate = ['estate', new Uint8Array(32)]; assert.match(nextStep(s), /janela dos herdeiros/i);
});
test('contract errors are explained in plain language', () => {
  assert.match(explain(new Error('Error(Contract, #312)')), /proposta mudou/);
  assert.match(explain(new Error('Error(Contract, #302)')), /não existe/);
  assert.match(explain(new Error('User rejected')), /cancelada/);
});

test('only classic assets expose an issuer, and the trustline error does not blame one side', () => {
  const issuer = 'GCAJBEN3CR55G6RCJCNENX5NT6PJOFE7JBT5O5VGKQ75VVZJ27CJWZZM';
  assert.deepEqual(classicAsset(`TUSDC:${issuer}`), { code: 'TUSDC', issuer });
  for (const name of ['native', 'My Token', 'TUSDC:notanaddress']) assert.equal(classicAsset(name), null);
  assert.match(explain(new Error('HostError: Error(Contract, #13)')), /sua carteira.*conta de destino/);
});

test('destinations from the generated bindings keep their value', () => {
  const config = base().plan.config;
  const read = (destination: { tag: string; values?: unknown[] }) => toPlan({ owner: 'G', config: { ...config, destination } }).config.destination;
  assert.deepEqual(read({ tag: 'Designated', values: undefined }), ['Designated']);
  assert.deepEqual(read({ tag: 'Heirs', values: [7n] }), ['Heirs', 7n]);
});

test('English changes the wording and the number format, and never reads "1,000" as 1', () => {
  setLang('en');
  try {
    assert.equal(money(12345678901n, 7), '1,234.5678901');
    assert.equal(amount('1000.5', 7), 10005000000n);
    assert.throws(() => amount('1,000', 7), /thousands separator/);
    const s = base(); assert.match(nextStep(s, 150), /Next check-in/);
    s.status.state = 1; s.status.grace_started = 200n; s.status.confirmations = ['a'];
    assert.match(nextStep(s, 215), /1 guardian confirmation still needed/);
    assert.match(explain(new Error('Error(Contract, #312)')), /proposal has changed/);
    // App messages that mention the network or a cancellation are not rewritten.
    assert.equal(explain(new AppError('The network refused the submission.')), 'The network refused the submission.');
    assert.match(explain(new Error('User rejected')), /signature was cancelled/);
  } finally { setLang('pt'); }
});

test('the link wins over the saved language, which wins over the browser', () => {
  assert.equal(detectLang('?lang=en', 'pt', 'pt-BR'), 'en');
  assert.equal(detectLang('', 'pt', 'en-US'), 'pt');
  assert.equal(detectLang('?lang=fr', null, 'pt-PT'), 'pt');
  assert.equal(detectLang('', null, 'es-AR'), 'en');
});

test('in Portuguese a dotted thousand is refused, not read as a small decimal', () => {
  for (const value of ['1.000', '12.500', '1.000.000']) assert.throws(() => amount(value, 7), /separador de milhar/);
  assert.equal(amount('1000', 7), 10000000000n);
  assert.equal(amount('1,000', 7), 10000000n);
  assert.equal(amount('0.125', 7), 1250000n);
  assert.equal(amount('1.5', 7), 15000000n);
});
