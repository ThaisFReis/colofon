import React, { useEffect, useState } from 'react';
import { type xdr } from '@stellar/stellar-sdk';
import { address, depositArgs } from './config.ts';
import { read, contracts } from './chain.ts';
import { date, explain, money, type Config, type Snapshot } from './domain.ts';
import { AppError, L, lang } from './i18n.ts';
import { closingWord, configFingerprint, editDraft, editedConfig, ownerBlock, PERIOD_KEYS, periodSeconds, revokeArgs, updateArgs, withdrawArgs, ownerAmount, type EditDraft, type PeriodKey } from './owner.ts';
export type OwnerView = 'cofre' | 'editar' | 'encerrar' | 'titular';
type Props = { data: Snapshot; wallet: string; disabled: boolean; action: (method: string, args: xdr.ScVal[], contract?: string) => Promise<void> };
export function OwnerLinks({ data, disabled, navigate }: { data: Snapshot; disabled: boolean; navigate?: (v: OwnerView) => void }) {
  if (!navigate) return null;
  return <nav className="owner-links" aria-label={L('Gerir o plano', 'Manage the plan')}>
    <button className="secondary" disabled={disabled || data.vault.released || data.status.state === 2} onClick={() => navigate('cofre')}>{L('Depositar e sacar', 'Deposit and withdraw')}</button>
    <button className="secondary" disabled={disabled || data.status.state !== 0} onClick={() => navigate('editar')}>{L('Editar plano', 'Edit plan')}</button>
    <button className="danger-outline close-link" disabled={disabled || ![0, 1].includes(data.status.state)} onClick={() => navigate('encerrar')}>{L('Encerrar plano', 'Close plan')}</button>
  </nav>;
}
const periodLabels = (): Record<PeriodKey, string> => ({ inactivity_secs: L('Sinal de vida a cada', 'Check-in every'), grace_secs: L('Prazo de espera', 'Grace period'), challenge_secs: L('Contestação do espólio', 'Estate challenge'), claim_window_secs: L('Prazo dos herdeiros', 'Heir claim window') });
const unitLabels = () => ({ days: L('dias', 'days'), hours: L('horas', 'hours'), minutes: L('minutos', 'minutes'), seconds: L('segundos', 'seconds') });
function ReadonlyReason({ reason }: { reason: string | null }) { return reason ? <p className="notice" role="status">{reason}</p> : null; }
export function VaultManage({ data: s, wallet, disabled, action }: Props) {
  const [tab, setTab] = useState<'deposit' | 'withdraw'>(s.status.state === 3 ? 'withdraw' : 'deposit');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [balance, setBalance] = useState<bigint | null>(null);
  const [balanceError, setBalanceError] = useState('');
  const [retry, setRetry] = useState(0);
  const reason = ownerBlock(s, wallet, tab);
  useEffect(() => { setError(''); setValue(''); }, [tab, lang()]);
  useEffect(() => {
    let current = true; setBalance(null); setBalanceError('');
    if (wallet !== s.plan.owner || !wallet) return;
    read<bigint>(s.plan.config.asset, 'balance', [address(wallet)]).then(result => { if (current) setBalance(result); }).catch(e => { if (current) setBalanceError(explain(e)); });
    return () => { current = false; };
  }, [wallet, s.plan.config.asset, s.plan.owner, s.at, retry, lang()]);
  function submit(e: React.FormEvent) {
    e.preventDefault(); setError('');
    try {
      if (reason) throw new AppError(reason);
      const parsed = ownerAmount(value, s.asset.decimals);
      if (tab === 'withdraw') void action('withdraw', withdrawArgs(s, wallet, value), contracts.vault.contractId);
      else {
        if (balance === null) throw new AppError(L('Confira o saldo da carteira antes de depositar.', 'Check the wallet balance before depositing.'));
        if (parsed > balance) throw new AppError(L('Sua carteira não tem saldo suficiente para esse depósito.', 'Your wallet does not have enough balance for this deposit.'));
        void action('deposit', depositArgs(s.id, wallet, value, s.asset.decimals), contracts.vault.contractId);
      }
    } catch (e) { setError(explain(e)); }
  }
  return <section className="section owner-screen">
    <p className="eyebrow">{L('Seu cofre', 'Your vault')}</p><h2>{L('Movimente no seu tempo.', 'Move it in your own time.')}</h2>
    <div className="vault-tabs" role="group" aria-label={L('Operação do cofre', 'Vault operation')}>
      <button type="button" className="secondary" aria-pressed={tab === 'deposit'} disabled={disabled} onClick={() => setTab('deposit')}>{L('Depositar', 'Deposit')}</button>
      <button type="button" className="secondary" aria-pressed={tab === 'withdraw'} disabled={disabled} onClick={() => setTab('withdraw')}>{L('Sacar', 'Withdraw')}</button>
    </div>
    <dl className="detail-list"><dt>{L('Saldo do cofre', 'Vault balance')}</dt><dd>{money(s.vault.balance, s.asset.decimals)} {s.asset.symbol}</dd>
      <dt>{L('Conta do titular', "Owner's account")}</dt><dd className="identifier">{s.plan.owner}</dd>
      <dt>{L('Saldo na carteira do titular', "Owner's wallet balance")}</dt><dd>{wallet !== s.plan.owner ? L('Conecte a carteira do titular para consultar.', "Connect the owner's wallet to look it up.") : balance === null ? balanceError || L('Consultando…', 'Loading…') : `${money(balance, s.asset.decimals)} ${s.asset.symbol}`}</dd></dl>
    {balanceError && <button type="button" className="text-button" disabled={disabled} onClick={() => setRetry(n => n + 1)}>{L('Consultar saldo novamente', 'Check the balance again')}</button>}
    {s.asset.classic && <p className="identifier">{L('Emissor', 'Issuer')}: {s.asset.classic.issuer}</p>}
    <ReadonlyReason reason={reason}/>
    <form onSubmit={submit}>
      <label htmlFor="vault-amount">{tab === 'deposit' ? L('Valor a depositar', 'Amount to deposit') : L('Valor a sacar', 'Amount to withdraw')} · {s.asset.symbol}</label>
      <input id="vault-amount" required inputMode="decimal" value={value} disabled={disabled || !!reason} onChange={e => { setValue(e.target.value); setError(''); }} placeholder={L('1000,00', '1000.00')} aria-describedby="vault-rule"/>
      <p id="vault-rule">{tab === 'withdraw' ? L('O cofre paga à conta do titular registrada acima. O saque não encerra o plano.', "The vault pays the owner's account shown above. Withdrawing does not close the plan.") : L('O depósito entra neste plano e não cria outro. Confira o ativo e o emissor antes de assinar.', 'This deposit enters this plan and does not create another one. Check the asset and issuer before signing.')}</p>
      {error && <p role="alert" className="mismatch">{error}</p>}
      <button disabled={disabled || !!reason || !value.trim() || (tab === 'deposit' && balance === null) || (tab === 'withdraw' && s.vault.balance === 0n)}>{tab === 'withdraw' ? L('Sacar para minha conta', 'Withdraw to my account') : L('Depositar no cofre', 'Deposit into the vault')}</button>
    </form>
  </section>;
}
export function EditPlan({ data: s, wallet, disabled, action }: Props) {
  const [draft, setDraft] = useState<EditDraft>(() => editDraft(s.plan.config));
  const [review, setReview] = useState<Config | null>(null);
  const [error, setError] = useState('');
  const reason = ownerBlock(s, wallet, 'update_plan');
  useEffect(() => { setReview(null); setError(''); }, [lang()]);
  function change(next: Partial<EditDraft>) { setDraft(d => ({ ...d, ...next })); setReview(null); setError(''); }
  function period(key: PeriodKey, patch: Partial<EditDraft['periods'][PeriodKey]>) { change({ periods: { ...draft.periods, [key]: { ...draft.periods[key], ...patch } } }); }
  function submit(e: React.FormEvent) {
    e.preventDefault(); setError('');
    try {
      const config = editedConfig(s, draft, wallet);
      if (configFingerprint(config) === configFingerprint(s.plan.config)) throw new AppError(L('Nenhuma alteração para salvar.', 'There are no changes to save.'));
      if (!review) setReview(config);
      else void action('update_plan', updateArgs(s, draft, wallet), contracts.registry.contractId);
    } catch (e) { setError(explain(e)); }
  }
  if (reason) return <section className="section"><h2>{L('Editar o plano.', 'Edit the plan.')}</h2><ReadonlyReason reason={reason}/></section>;
  const isPrivate = s.plan.config.destination[0] === 'Heirs';
  return <section className="section owner-screen"><p className="eyebrow">{L('Configuração do plano', 'Plan settings')}</p><h2>{L('Seu plano acompanha suas escolhas.', 'Your plan follows your choices.')}</h2>
    <p>{L('O ativo do cofre não pode ser trocado. As mudanças não renovam o sinal de vida; confira o prazo depois de salvar.', 'The vault asset cannot be changed. Edits do not renew your check-in; check the deadline after saving.')}</p>
    <dl className="detail-list"><dt>{L('Ativo fixo', 'Fixed asset')}</dt><dd>{s.asset.symbol} <span className="identifier">{s.plan.config.asset}</span></dd></dl>
    <form className="create-form" onSubmit={submit}>
      <fieldset disabled={disabled}><legend>{L('Destino', 'Destination')}</legend>
        {isPrivate ? <><p>{L('O modo privado é mantido. Sem uma nova raiz, a lista e as partes dos herdeiros permanecem iguais.', 'Private mode is preserved. Without a new root, the heir list and shares remain unchanged.')}</p><label htmlFor="replacement-root">{L('Nova raiz pública da lista (opcional, em decimal)', 'New public list root (optional, decimal)')}</label><input id="replacement-root" placeholder={L("Cole o código numérico da nova lista", "Paste the numeric code for the new list")} className="identifier" inputMode="numeric" value={draft.replacementRoot} onChange={e => change({ replacementRoot: e.target.value, materialsReady: false })}/><p>{L('Use somente a raiz pública gerada para a nova lista, nunca um arquivo com segredos. Gere a árvore, os kits e o pacote fora desta tela e refaça a entrega antes de salvar.', 'Use only the public root generated for the new list, never a file containing secrets. Generate the tree, kits and package outside this screen and deliver the replacements before saving.')}</p>{draft.replacementRoot.trim() && <label className="check"><input type="checkbox" checked={draft.materialsReady} onChange={e => change({ materialsReady: e.target.checked })}/>{L('Gerei e entreguei os novos kits e o pacote. Entendo que os materiais antigos deixarão de conferir com o plano.', 'I generated and delivered the new kits and package. I understand that the old materials will no longer match the plan.')}</label>}</> : <><label className="check"><input type="radio" name="edit-destination" checked={draft.mode === 'Designated'} onChange={() => change({ mode: 'Designated' })}/>{L('Conta do espólio, designada depois do óbito', 'Estate account, designated after death')}</label><label className="check"><input type="radio" name="edit-destination" checked={draft.mode === 'Trust'} onChange={() => change({ mode: 'Trust' })}/>{L('Trust · conta fixa', 'Trust · fixed account')}</label>{draft.mode === 'Trust' && <><label htmlFor="edit-trust">{L('Conta pública do trust', 'Public trust account')}</label><input id="edit-trust" placeholder={L("Cole o endereço público da conta", "Paste the public account address")} required value={draft.trust} onChange={e => change({ trust: e.target.value })}/></>}</>}
      </fieldset>
      <fieldset disabled={disabled}><legend>{L('Guardiões', 'Guardians')}</legend>{draft.guardians.map((g, i) => <div key={i} className="guardian-field"><label htmlFor={'edit-guardian-' + i}>{L('Guardião', 'Guardian')} {i + 1}</label><div className="inline"><input placeholder={L('Cole o endereço público desta pessoa', 'Paste this person’s public address')} id={'edit-guardian-' + i} required className="identifier" value={g} onChange={e => change({ guardians: draft.guardians.map((v, index) => index === i ? e.target.value : v) })}/>{draft.guardians.length > 1 && <button className="secondary" type="button" aria-label={L('Remover guardião ', 'Remove guardian ') + (i + 1)} onClick={() => change({ guardians: draft.guardians.filter((_, index) => index !== i) })}>{L('Remover', 'Remove')}</button>}</div></div>)}<button className="secondary" type="button" disabled={draft.guardians.length >= 10} onClick={() => change({ guardians: [...draft.guardians, ''] })}>{L('Adicionar guardião', 'Add guardian')}</button><label htmlFor="edit-quorum">{L('Confirmações necessárias', 'Confirmations required')}</label><input id="edit-quorum" placeholder={L("Ex.: 2", "e.g. 2")} type="number" required min="1" max={draft.guardians.length} value={draft.threshold || ''} onChange={e => change({ threshold: Number(e.target.value) })}/></fieldset>
      <fieldset disabled={disabled}><legend>{L('Prazos', 'Periods')}</legend><div className="periods">{PERIOD_KEYS.map(key => <div key={key}><label htmlFor={'edit-' + key}>{periodLabels()[key]}</label><input placeholder={L('Ex.: 30', 'e.g. 30')} id={'edit-' + key} inputMode="numeric" required pattern="[1-9][0-9]*" value={draft.periods[key].value} onChange={e => period(key, { value: e.target.value })}/><label className="sr-only" htmlFor={'unit-' + key}>{L('Unidade de', 'Unit for')} {periodLabels()[key]}</label><select id={'unit-' + key} value={draft.periods[key].unit} onChange={e => period(key, { unit: e.target.value as EditDraft['periods'][PeriodKey]['unit'] })}>{Object.entries(unitLabels()).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>)}</div></fieldset>
      {review && <div className="review"><p className="eyebrow">{L('Confira antes de assinar', 'Check before signing')}</p><h3>{L('Resumo das alterações', 'Change summary')}</h3><p>{L('Destino', 'Destination')}: {review.destination[0] === 'Heirs' ? L('Partes privadas dos herdeiros', 'Private heir shares') : review.destination[0] === 'Trust' ? L('Trust', 'Trust') + ' · ' + String(review.destination[1]) : L('Conta do espólio', 'Estate account')}.</p>{isPrivate && draft.replacementRoot.trim() && <p>{L('A raiz pública será atualizada; os novos materiais precisam estar com os destinatários.', 'The public root will be updated; the recipients must have the new materials.')}</p>}<p>{L('Com estas regras, o prazo do próximo sinal de vida é', 'With these settings, the next check-in deadline is')} <strong>{date(s.status.last_check_in + review.inactivity_secs)}</strong>. {L('O prazo conta a partir do último sinal de vida, não da edição.', 'The period starts at the last check-in, not at the edit.')}</p>{s.status.last_check_in + review.inactivity_secs <= BigInt(Math.floor(Date.now() / 1000)) && <p className="notice">{L('Esse prazo já passou. O prazo de espera poderá ser aberto depois de salvar; dê o sinal de vida antes se quiser renovar o prazo.', 'That deadline has already passed. Grace may start after saving; check in first if you want to renew the period.')}</p>}<p>{review.threshold} {L('de', 'of')} {review.guardians.length} {L('guardiões precisam confirmar.', 'guardians must confirm.')}</p><ul className="identifier">{review.guardians.map(g => <li key={g}>{g}</li>)}</ul><dl className="review-periods">{PERIOD_KEYS.map(key => <div key={key}><dt>{periodLabels()[key]}</dt><dd>{draft.periods[key].value} {unitLabels()[draft.periods[key].unit]} <small>({String(periodSeconds(draft.periods[key]))} s)</small></dd></div>)}</dl></div>}
      {error && <p className="mismatch" role="alert">{error}</p>}<button disabled={disabled}>{review ? L('Assinar alterações', 'Sign changes') : L('Revisar alterações', 'Review changes')}</button>
    </form>
  </section>;
}
export function ClosePlan({ data: s, wallet, disabled, action, withdraw }: Props & { withdraw: () => void }) {
  const [word, setWord] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setWord(''); setError(''); }, [lang()]);
  const reason = ownerBlock(s, wallet, 'revoke');
  if (s.status.state === 3) return <section className="section owner-screen"><h2>{L('Plano encerrado.', 'Plan closed.')}</h2><p>{L('O plano não pode ser reativado. O saldo que não foi liberado continua disponível para saque pelo titular.', 'The plan cannot be reactivated. The unreleased balance remains available for the owner to withdraw.')}</p><button className="secondary" disabled={disabled || !!ownerBlock(s, wallet, 'withdraw') || s.vault.balance === 0n} onClick={withdraw}>{L('Sacar saldo do cofre', 'Withdraw the vault balance')}</button></section>;
  function submit(e: React.FormEvent) {
    e.preventDefault(); setError(''); try { void action('revoke', revokeArgs(s, wallet, word)); } catch (e) { setError(explain(e)); }
  }
  return <section className="section owner-screen"><p className="eyebrow">{L('Encerramento definitivo', 'Permanent closure')}</p><h2>{L('Encerrar o plano nº', 'Close plan no.')} {s.id}?</h2><p>{L('O plano não poderá ser reativado. O cofre nunca liberará os ativos aos beneficiários deste plano.', 'The plan cannot be reactivated. The vault will never release assets to this plan’s beneficiaries.')}</p><p>{L('Você poderá sacar', 'You will be able to withdraw')} <strong>{money(s.vault.balance, s.asset.decimals)} {s.asset.symbol}</strong>. {L('Encerrar e sacar são operações separadas. Nenhum saque será enviado automaticamente.', 'Closing and withdrawing are separate operations. No withdrawal will be sent automatically.')}</p><ReadonlyReason reason={reason}/><form onSubmit={submit}><label htmlFor="close-word">{L('Digite', 'Type')} <strong>{closingWord()}</strong> {L('para confirmar', 'to confirm')}</label><input placeholder={closingWord()} id="close-word" value={word} autoComplete="off" spellCheck={false} disabled={disabled || !!reason} onChange={e => { setWord(e.target.value); setError(''); }}/>{error && <p className="mismatch" role="alert">{error}</p>}<button className="danger" disabled={disabled || !!reason || word !== closingWord()}>{L('Encerrar plano', 'Close plan')}</button></form></section>;
}
