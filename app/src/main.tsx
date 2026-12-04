import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { nativeToScVal } from '@stellar/stellar-sdk';
import { amount, date, explain, hex, money, nextStep, paid, planId, short, stateNames, sweepBlock, type Snapshot } from './domain';
import { addTrustline, address, assetInfo, configScVal, connect, contracts, depositArgs, hashArg, invoke, loadPlan, PendingTransaction, read, receipt, u64, validAccount, validateCreate, type CreateInput } from './chain';
import { checkClaim, claimArgs, parseProof, type HeirProof } from './claim.ts';
import { FinalTransactionError, readPending, type PendingRecord } from './transactions.ts';
import logo from '../../site/assets/colofon.svg';
import './style.css';

const allViews = ['publico', 'titular', 'criar', 'confirmar', 'designar', 'parte', 'receber'] as const;
type View = typeof allViews[number];
const views: [View, string][] = [['publico', 'Consultar plano'], ['titular', 'Sou titular'], ['confirmar', 'Sou guardião'], ['parte', 'Sou herdeiro'], ['receber', 'Receber pelo espólio']];
const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
function Tx({ hash }: { hash: string }) { return <a href={txUrl(hash)} target="_blank" rel="noreferrer">Ver transação {short(hash)} ↗</a>; }
function App() {
  const initial = new URLSearchParams(location.hash.slice(1));
  const [view, setView] = useState<View>(((allViews as readonly string[]).includes(initial.get('tela') || '') ? initial.get('tela') : 'publico') as View);
  const [id, setId] = useState(initial.get('plano') || '');
  const [data, setData] = useState<Snapshot | null>(null);
  const [wallet, setWallet] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [details, setDetails] = useState('');
  const [lastTx, setLastTx] = useState('');
  const [journalError] = useState(() => { try { readPending(localStorage); return ''; } catch (e) { return explain(e); } });
  const [pending, setPending] = useState<PendingRecord | null>(() => { try { return readPending(localStorage); } catch { return null; } });
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== 'colofon:pending') return;
      try { setPending(readPending(localStorage)); } catch (e) { report(e); }
    };
    addEventListener('storage', changed); return () => removeEventListener('storage', changed);
  }, []);
  const request = useRef(0);
  const lock = useRef(false);
  function report(e: unknown) { setError(explain(e)); setDetails(String(e)); }
  function navigate(next: View, plan = data?.id || id) { setView(next); location.hash = new URLSearchParams({ tela: next, ...(plan ? { plano: plan } : {}) }).toString(); setError(''); setMessage(''); }
  useEffect(() => {
    const listener = () => {
      const q = new URLSearchParams(location.hash.slice(1));
      const next = q.get('tela');
      if (!next || !(allViews as readonly string[]).includes(next)) return;
      setView(next as View);
      const n = q.get('plano') || '';
      setId(n);
      if (n && n !== data?.id) void refresh(n);
      else if (!n) { ++request.current; setData(null); setLoading(false); }
    };
    addEventListener('hashchange', listener);
    return () => removeEventListener('hashchange', listener);
  }, [data?.id]);
  async function refresh(plan = id) {
    const current = ++request.current;
    setLoading(true); setError(''); setData(null);
    try { planId(plan); const result = await loadPlan(plan); if (current === request.current) setData(result); }
    catch (e) { if (current === request.current) report(e); }
    finally { if (current === request.current) setLoading(false); }
  }
  useEffect(() => { if (id) void refresh(id); }, []);
  async function run(action: () => Promise<void>) {
    if (lock.current || pending || journalError) return;
    lock.current = true; setBusy(true); setError(''); setMessage(''); setLastTx('');
    try { await action(); }
    catch (e) {
      try { const record = readPending(localStorage); setPending(record); if (record) setLastTx(record.hash); } catch { /* Preserve the original actionable error. */ }
      if (e instanceof PendingTransaction) setLastTx(e.hash);
      report(e);
    } finally { lock.current = false; setBusy(false); }
  }
  async function call(contract: string, method: string, args: Parameters<typeof invoke>[3]) {
    if (!wallet) throw new Error('Conecte sua Freighter para assinar.');
    const result = await invoke(wallet, contract, method, args, setMessage);
    setLastTx(result.hash); return result;
  }
  async function planAction(method: string, args: Parameters<typeof invoke>[3], contract = contracts.trigger.contractId) {
    await run(async () => { await call(contract, method, args); setMessage('Transação confirmada na rede.'); await refresh(data!.id); });
  }
  async function recover() {
    if (!pending || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await receipt(pending);
      if (pending.method === 'create_plan') {
        const newId = String(result.value); planId(newId);
        localStorage.setItem('colofon:created-plan', newId); setId(newId); navigate('titular', newId); await refresh(newId);
      } else if (pending.planId || id) { const plan = pending.planId || id; setId(plan); const recoveredView: View = ({ check_in: 'titular', deposit: 'titular', confirm_death: 'confirmar', propose_estate: 'designar', approve_estate: 'designar', contest_estate: 'designar', claim_estate: 'receber', claim_zk: 'parte', sweep: 'receber' } as Record<string, View>)[pending.method] || 'publico'; navigate(recoveredView, plan); await refresh(plan); }
      setLastTx(result.hash); setMessage('Transação confirmada. Confira o saldo antes de continuar.');
      localStorage.removeItem('colofon:pending'); setPending(null);
    } catch (e) {
      report(e);
      // Only a definitive ledger failure permits a new submission.
      if (e instanceof FinalTransactionError) { localStorage.removeItem('colofon:pending'); setPending(null); }
    } finally { lock.current = false; setBusy(false); }
  }
  const disabled = busy || loading || !!pending || !!journalError;
  return <>
    <a className="skip" href="#conteudo">Pular para o conteúdo</a>
    <header className="mast"><a className="brand" href={import.meta.env.VITE_SITE_URL || './site/index.html'}><img src={logo} alt=""/>Colofon</a><span className="edition">Seu plano, em ordem.</span><button className="wallet secondary" disabled={disabled} onClick={() => void run(async () => { setWallet(await connect()); setMessage('Carteira conectada na rede de testes.'); })}>{wallet ? short(wallet) + ' · Trocar' : 'Conectar Freighter'}</button></header>
    <div className="network">Stellar · Rede de testes <span>Use apenas ativos de teste.</span></div>
    <nav className="tabs" aria-label="Seu papel no plano">{views.map(([key, label]) => <button key={key} aria-current={view === key || (key === 'confirmar' && view === 'designar') ? 'page' : undefined} disabled={disabled} onClick={() => navigate(key)}>{label}</button>)}<button className="create-link" disabled={disabled} onClick={() => navigate('criar')}>Criar plano <span>↗</span></button></nav>
    <main id="conteudo">
      <div className="page-heading"><p className="eyebrow">{view === 'publico' ? 'Registro público' : view === 'criar' ? 'Organizar em vida' : 'Acompanhar o plano'}</p><h1>{({ publico: 'Um plano, às claras.', titular: 'Seu plano está por aqui.', criar: 'Deixe tudo em ordem.', confirmar: 'Cuidar também é conferir.', designar: 'O destino, com cuidado.', parte: 'Receber a minha parte.', receber: 'Receber pelo espólio.' })[view]}</h1><p className="intro">{({ publico: 'Consulte o estado e os registros de um plano. Não é preciso conectar uma carteira.', titular: 'Um sinal seu renova o prazo. Confira o cofre e mantenha seu plano em dia.', criar: 'Escolha o destino, as pessoas de confiança e os prazos do seu plano.', confirmar: 'Confira os prazos e as informações antes de confirmar o falecimento.', designar: 'Os guardiões conferem o documento e aprovam a mesma conta do espólio.', parte: 'Sua prova mostra que a parte é sua, sem revelar quem são os outros herdeiros.', receber: 'Acompanhe a designação e confira quando os ativos podem ser recebidos.' })[view]}</p></div>
      {view !== 'criar' && <form className="lookup" onSubmit={e => { e.preventDefault(); location.hash = new URLSearchParams({ tela: view, plano: id }).toString(); void refresh(); }}><label htmlFor="plan-id">Número do plano</label><div><input id="plan-id" inputMode="numeric" pattern="[1-9][0-9]*" required value={id} disabled={disabled} onChange={e => { setId(e.target.value); setData(null); ++request.current; }}/><button disabled={disabled}>{loading ? 'Consultando…' : 'Consultar plano'}</button></div></form>}
      <div aria-live="polite" aria-atomic="true">{message && <p className="notice">{message}</p>}{lastTx && <p className="transaction"><Tx hash={lastTx}/></p>}{error && <div className="notice error" role="alert"><p>{error}</p><details><summary>Detalhes técnicos</summary><pre>{details}</pre></details></div>}</div>
      {journalError && <p className="notice error" role="alert">{journalError}</p>}
      {pending && <aside className="notice"><h2>Há uma transação aguardando confirmação.</h2><p>Confira o resultado antes de enviar outra operação, inclusive após recarregar a página.</p><Tx hash={pending.hash}/><button className="secondary" disabled={busy} onClick={() => void recover()}>Consultar confirmação</button></aside>}
      {view === 'criar' ? <Create key={wallet} wallet={wallet} disabled={disabled} run={run} call={call} progress={setMessage} complete={async newId => { setId(newId); navigate('titular', newId); await refresh(newId); }}/>
      : loading ? <p className="empty" role="status">Consultando os contratos na Stellar…</p>
      : data ? <><PlanSummary data={data}/>{view === 'publico' ? <History id={data.id}/>
        : view === 'titular' ? <Owner key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction}/>
        : view === 'confirmar' ? <Guardian key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction} designate={() => navigate('designar')}/>
        : view === 'designar' ? <Estate key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction}/>
        : view === 'parte' ? <Heir key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction} run={run} progress={setMessage}/>
        : <Receive key={data.id} data={data} disabled={disabled || !wallet} action={planAction}/>}
        {view !== 'publico' && <button className="text-button" disabled={disabled} onClick={() => navigate('publico')}>Ver página pública do plano ↗</button>}
        <p className="updated">Consulta de {new Date(data.at).toLocaleString('pt-BR')}. <button className="text-button" disabled={disabled} onClick={() => void refresh()}>Atualizar dados</button></p>
      </> : <div className="empty"><p>Informe o número do plano para acompanhar seus registros.</p>{view === 'titular' && <button className="secondary" disabled={disabled} onClick={() => navigate('criar')}>Ainda não tenho plano</button>}</div>}
    </main><footer><span className="brand small">Colofon</span><p>Para quem fica, tudo em ordem.</p><a href="https://github.com/ThaisFReis/heranca-stellar" target="_blank" rel="noreferrer">Código aberto ↗</a></footer>
  </>;
}
function PlanSummary({ data: s }: { data: Snapshot }) {
  const { plan: { config: c }, status: t, vault: v } = s;
  const label = paid(s) ? 'Pago' : stateNames[t.state];
  return <section className="summary-panel" aria-label="Resumo do plano"><div className="summary-top"><p className="eyebrow">Plano nº {s.id}</p><span className={'status state-' + t.state}>{label}</span></div><ol className="steps" aria-label="Etapas do plano">{(t.state === 3 ? ['Encerrado'] : ['Ativo', 'Carência', 'Executado', 'Pago']).map((step, n) => <li key={step} aria-current={step === label ? 'step' : undefined}><span>{t.state === 3 ? '—' : n + 1}</span>{step}</li>)}</ol><dl className="facts"><div><dt>Destino</dt><dd>{c.destination[0] === 'Designated' ? 'Conta do espólio' : c.destination[0] === 'Trust' ? 'Trust · conta fixa' : 'Partes privadas dos herdeiros'}</dd></div><div><dt>{v.released ? 'Saldo a receber' : 'Saldo do cofre'}</dt><dd>{money(v.balance, s.asset.decimals)} <small>{s.asset.symbol}</small></dd></div><div><dt>Guardiões</dt><dd>{c.guardians.length} <small>· quórum de {c.threshold}</small></dd></div><div><dt>Confirmações de óbito</dt><dd>{t.confirmations.filter(g => c.guardians.includes(g)).length} <small>de {c.threshold}</small></dd></div></dl><div className="next"><p className="eyebrow">Próximo passo</p><p>{nextStep(s)}</p></div><p className="privacy">A lista de herdeiros, as partes e os segredos não aparecem nesta página.</p></section>;
}
type Action = (method: string, args: Parameters<typeof invoke>[3], contract?: string) => Promise<void>;
type ScreenProps = { data: Snapshot; wallet: string; disabled: boolean; action: Action };
function Owner({ data: s, wallet, disabled, action }: ScreenProps) {
  const [value, setValue] = useState('');
  const [validation, setValidation] = useState('');
  const owner = wallet === s.plan.owner;
  const active = s.status.state === 0 || s.status.state === 1;
  if (!active) return <section className="section"><p className="eyebrow">Titular</p><h2>{s.status.state === 2 ? 'O plano foi executado.' : 'O plano está encerrado.'}</h2><p>Este painel está em modo de consulta. {s.status.state === 2 ? 'O check-in não pode mais reativar o plano.' : 'O plano não pode ser reativado; o titular mantém o direito de sacar o saldo não liberado.'}</p></section>;
  const inGrace = s.status.state === 1;
  const deadline = inGrace ? s.status.grace_started + s.plan.config.grace_secs : s.status.last_check_in + s.plan.config.inactivity_secs;
  return <section className="section"><p className="eyebrow">Titular</p><h2>Um sinal seu faz diferença.</h2>{!owner && <p className="notice">{wallet ? 'Esta carteira não é titular deste plano.' : 'Conecte a carteira do titular para fazer check-in.'}</p>}<div className="owner-check"><div className={inGrace ? "day-number grace-number" : "day-number"}>{Math.max(0, Math.ceil((Number(deadline) - Date.now() / 1000) / 86400))}<small>{inGrace ? "dias até o fim da carência" : "dias até o check-in"}</small><small>Até {date(deadline)}</small></div><div><button disabled={disabled || !owner || !active} onClick={() => void action('check_in', [u64(s.id)])}>{s.status.state === 1 ? 'Estou aqui: cancelar a carência' : 'Estou aqui (check-in)'}</button><p>Seu check-in antes da execução reativa o plano e apaga as confirmações dos guardiões.</p></div></div>
      {active && !s.vault.released && <form className="deposit" onSubmit={e => { e.preventDefault(); setValidation(''); try { void action('deposit', depositArgs(s.id, wallet, value, s.asset.decimals), contracts.vault.contractId); } catch (e) { setValidation(explain(e)); } }}><h3>{s.vault.balance === 0n ? 'Falta depositar no cofre.' : 'Adicionar ao cofre'}</h3><label htmlFor="deposit-value">Valor em {s.asset.symbol}</label><div className="inline"><input id="deposit-value" value={value} inputMode="decimal" required onChange={e => setValue(e.target.value)} disabled={disabled || !owner}/><button disabled={disabled || !owner}>Depositar</button></div>{validation && <p role="alert">{validation}</p>}<p>Uma nova assinatura. O depósito não cria outro plano.</p></form>}
      <div className="delivery"><h3>Instruções para quem fica</h3><p>Cite no testamento apenas o número do plano, a rede e o contrato público. Revise a referência com seu advogado.</p><blockquote>Plano nº {s.id} do protocolo Colofon, na rede de testes da Stellar. Registro: <span className="identifier">{contracts.registry.contractId}</span>.</blockquote><p>Entregue o link público aos guardiões e ao inventariante. Não inclua chaves ou segredos no testamento.</p><a href={'#' + new URLSearchParams({ tela: 'publico', plano: s.id }).toString()}>Abrir referência pública ↗</a></div>
    </section>;
}
function Guardian({ data: s, wallet, disabled, action, designate }: ScreenProps & { designate: () => void }) {
  const [sure, setSure] = useState(false);
  useEffect(() => setSure(false), [s.id, wallet, s.status.state]);
  const guardian = s.plan.config.guardians.includes(wallet);
  const confirmed = s.status.confirmations.includes(wallet);
  return <section className="section"><p className="eyebrow">Guardião</p><h2>Confirme só se tiver certeza.</h2><p>O guardião não movimenta os ativos e não vê a lista dos herdeiros.</p>{!guardian && <p className="notice">{wallet ? 'Esta carteira não é guardiã deste plano.' : 'Conecte a carteira de um guardião.'}</p>}{s.status.state === 1 ? <><p>A carência termina em <strong>{date(s.status.grace_started + s.plan.config.grace_secs)}</strong>. Confira a certidão de óbito ou a informação da família.</p><label className="check"><input type="checkbox" checked={sure} disabled={disabled || !guardian || confirmed} onChange={e => setSure(e.target.checked)}/>Tenho certeza do falecimento.</label><button className="danger" disabled={disabled || !guardian || !sure || confirmed} onClick={() => void action('confirm_death', [u64(s.id), address(wallet)])}>{confirmed ? 'Sua confirmação está registrada' : 'Confirmar falecimento'}</button><p>Isso não libera os ativos imediatamente. Um check-in antes da execução apaga sua confirmação.</p></> : <p className="notice">A confirmação de falecimento só está disponível durante a carência.</p>}{s.status.state === 2 && s.plan.config.destination[0] !== 'Trust' && <button disabled={disabled} onClick={designate}>Designar a conta do espólio →</button>}</section>;
}
function Estate({ data: s, wallet, disabled, action }: ScreenProps) {
  const [account, setAccount] = useState('');
  const [doc, setDoc] = useState<Uint8Array | null>(null);
  const [filename, setFilename] = useState('');
  const [notice, setNotice] = useState('');
  const [replace, setReplace] = useState(false);
  const [contest, setContest] = useState(false);
  const [reason, setReason] = useState('');
  const fileVersion = useRef(0);
  const p = s.proposal;
  useEffect(() => () => { ++fileVersion.current; }, []);
  useEffect(() => { ++fileVersion.current; setDoc(null); setFilename(''); setReplace(false); setContest(false); setReason(''); }, [s.id, wallet, p ? hex(p.doc_hash) : '', p?.account]);
  const finalProposal = !!p && p.ready_at > 0n && Number(p.ready_at) <= Math.floor(Date.now() / 1000);
  const eligible = !finalProposal && s.status.state === 2 && s.plan.config.destination[0] !== 'Trust' && s.plan.config.guardians.includes(wallet) && !s.estate;
  const matching = !!doc && !!p && hex(doc) === hex(p.doc_hash);
  async function file(e: React.ChangeEvent<HTMLInputElement>) {
    const version = ++fileVersion.current; setDoc(null); setNotice(''); const f = e.target.files?.[0]; setFilename(f?.name || '');
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) { setNotice('Escolha um documento de até 25 MB.'); return; }
    try { const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())); if (version === fileVersion.current) setDoc(digest); } catch { if (version === fileVersion.current) setNotice('Não foi possível ler o documento.'); }
  }
  return <section className="section"><p className="eyebrow">Designação do espólio</p><h2>Uma conta, o mesmo documento.</h2><p>O documento fica neste navegador. Só seu hash é registrado na rede.</p>{!eligible && <p className="notice">{s.estate || finalProposal ? 'A designação já é definitiva. Atualize a consulta para conferir o recebimento.' : 'É preciso ser guardião, com o plano executado e sem destino fixo.'}</p>}
    {p && <div className="document"><h3>Proposta registrada</h3><p className="identifier">{p.account}</p><p className="identifier">SHA-256 · {hex(p.doc_hash)}</p><p>{p.approvals.length} de {s.plan.config.threshold} aprovações.</p>{p.ready_at > 0n && <p>Contestação até {date(p.ready_at)}.</p>}</div>}
    <label htmlFor="document-file">{p ? 'Carregue a cópia recebida para conferir ou propor outra conta' : 'Documento que nomeia o inventariante ou executor'}</label><input id="document-file" type="file" disabled={disabled || !eligible} onChange={e => void file(e)}/>{filename && <p>{filename}</p>}{doc && <p className="identifier">SHA-256 · {hex(doc)}</p>}{p && doc && <p className={matching ? 'match' : 'mismatch'} role="status">{matching ? '✓ O documento confere com a proposta.' : 'O documento não confere. A aprovação continua bloqueada.'}</p>}{notice && <p role="alert">{notice}</p>}
    {p && <><button disabled={disabled || !eligible || !matching || p.approvals.includes(wallet) || p.ready_at > 0n} onClick={() => void action('approve_estate', [u64(s.id), address(wallet), address(p.account), hashArg(p.doc_hash)])}>{p.approvals.includes(wallet) ? 'Sua aprovação está registrada' : 'Aprovar esta conta e documento'}</button><div className="contest"><label htmlFor="contest-reason">Motivo da contestação (fica apenas nesta página)</label><textarea id="contest-reason" value={reason} disabled={disabled || !eligible} onChange={e => setReason(e.target.value)}/><label className="check"><input type="checkbox" checked={contest} disabled={disabled || !eligible} onChange={e => setContest(e.target.checked)}/>Entendo que a contestação cancela a proposta e suas aprovações.</label><button className="danger" disabled={disabled || !eligible || !contest || !reason.trim()} onClick={() => void action('contest_estate', [u64(s.id), address(wallet)])}>Contestar proposta</button></div></>}
    <form onSubmit={e => { e.preventDefault(); if (doc && validAccount(account)) void action('propose_estate', [u64(s.id), address(wallet), address(account), hashArg(doc)]); }}><h3>{p ? 'Substituir a proposta' : 'Propor a conta do espólio'}</h3><label htmlFor="estate-account">Endereço público da conta do espólio</label><input id="estate-account" className="identifier" value={account} disabled={disabled || !eligible} onChange={e => setAccount(e.target.value.trim())} required placeholder="G…"/>{p && <label className="check"><input type="checkbox" checked={replace} disabled={disabled || !eligible} onChange={e => setReplace(e.target.checked)}/>Entendo que esta proposta substitui a anterior e zera as aprovações.</label>}<button disabled={disabled || !eligible || !doc || !validAccount(account) || (!!p && !replace)}>Propor esta conta</button></form>
  </section>;
}
function Receive({ data: s, disabled, action }: Omit<ScreenProps, 'wallet'>) {
  const [fileHash, setFileHash] = useState('');
  const [error, setError] = useState('');
  const fileVersion = useRef(0);
  useEffect(() => () => { ++fileVersion.current; }, []);
  useEffect(() => { ++fileVersion.current; setFileHash(''); setError(''); }, [s.id, s.proposal?.account, s.proposal ? hex(s.proposal.doc_hash) : '']);
  const privateMode = s.plan.config.destination[0] === 'Heirs';
  const trust = s.plan.config.destination[0] === 'Trust';
  const canReceive = !!s.estate && s.status.state === 2 && !privateMode && s.vault.balance > 0n;
  return <section className="section"><p className="eyebrow">Recebimento</p><h2>{privateMode ? 'O que sobrar segue ao espólio.' : 'O valor segue ao destino registrado.'}</h2><p>Qualquer carteira pode pagar a taxa. Os ativos só vão para a conta registrada; a carteira que envia não pode escolher outro destino.</p><dl className="detail-list"><dt>Conta de destino</dt><dd className="identifier">{s.estate?.[0] || s.proposal?.account || 'Aguardando proposta dos guardiões'}</dd><dt>{privateMode ? 'Ainda no cofre' : 'Valor disponível'}</dt><dd>{money(s.vault.balance, s.asset.decimals)} {s.asset.symbol}</dd></dl>{!trust && s.proposal && <><p className="identifier">Documento · {hex(s.proposal.doc_hash)}</p><label htmlFor="receive-document">Conferir uma cópia do documento</label><input id="receive-document" type="file" disabled={disabled} onChange={async e => { const version = ++fileVersion.current; setFileHash(''); setError(''); const f = e.target.files?.[0]; if (!f) return; if (f.size > 25 * 1024 * 1024) { setError('Escolha um documento de até 25 MB.'); return; } try { const digest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))); if (version === fileVersion.current) setFileHash(digest); } catch { if (version === fileVersion.current) setError('Não foi possível ler o arquivo.'); } }}/>{fileHash && <p role="status">{fileHash === hex(s.proposal.doc_hash) ? '✓ O documento confere.' : 'O documento não confere com a proposta.'}</p>}{error && <p role="alert">{error}</p>}</>}{privateMode ? <Sweep data={s} disabled={disabled} action={action}/> : <><p>{nextStep(s)}</p><button disabled={disabled || !canReceive} onClick={() => void action('claim_estate', [u64(s.id)], contracts.vault.contractId)}>{paid(s) ? 'Pagamento concluído' : trust ? 'Receber na conta do trust' : 'Receber no espólio'}</button></>}<p>Se a conta ainda não aceita o ativo, o responsável pela conta deve criar a trustline na carteira de destino antes do recebimento.</p></section>;
}
function Sweep({ data: s, disabled, action }: Omit<ScreenProps, 'wallet'>) {
  const block = sweepBlock(s);
  return <><p>Este é um plano de partes privadas. Cada herdeiro recebe a própria parte com uma prova. Depois da janela, o que não foi recebido pode ser enviado de uma vez à conta do espólio.</p>
    {s.vault.released && !s.vault.swept && <p>Já recebido pelos herdeiros: <strong>{money(s.vault.paid, s.asset.decimals)}</strong> de {money(s.vault.frozen, s.asset.decimals)} {s.asset.symbol}.</p>}
    {block && <p className="notice">{block}</p>}
    <button disabled={disabled || !!block} onClick={() => void action('sweep', [u64(s.id)], contracts.vault.contractId)}>Enviar o restante ao espólio</button>
    {!block && <p>Depois deste envio, nenhum herdeiro poderá mais receber a parte.</p>}</>;
}
function Heir({ data: s, wallet, disabled, action, run, progress }: ScreenProps & { run: (f: () => Promise<void>) => Promise<void>; progress: (s: string) => void }) {
  const [recipient, setRecipient] = useState(wallet);
  const [proof, setProof] = useState<HeirProof | null>(null);
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState<bigint | null>(null);
  const [needsTrust, setNeedsTrust] = useState(false);
  const version = useRef(0);
  useEffect(() => () => { ++version.current; }, []);
  const [kind, root] = s.plan.config.destination;
  if (kind !== 'Heirs') return <section className="section"><p className="eyebrow">Herdeiro</p><h2>Este plano não tem partes privadas.</h2><p>O valor segue para a conta do espólio ou do trust, que faz a divisão conforme o inventário.</p></section>;
  const open = s.status.state === 2 && s.vault.released && !s.vault.swept;
  const reset = () => { setReady(null); setNeedsTrust(false); };
  async function files(e: React.ChangeEvent<HTMLInputElement>) {
    const current = ++version.current; reset(); setProof(null); setProblem('');
    const chosen = Array.from(e.target.files || []);
    if (!chosen.length) return;
    try {
      if (chosen.length !== 2 || chosen.some(f => f.size > 64 * 1024)) throw new Error('Selecione juntos os dois arquivos: proof.json e public.json.');
      const parsed = parseProof(await Promise.all(chosen.map(f => f.text())));
      if (current === version.current) setProof(parsed);
    } catch (error) { if (current === version.current) setProblem(explain(error)); }
  }
  async function check() {
    reset();
    if (!proof) throw new Error('Carregue os arquivos da prova.');
    if (!validAccount(recipient) && !/^C[A-Z2-7]{55}$/.test(recipient)) throw new Error('Informe a conta que a prova paga.');
    const value = checkClaim(proof, { id: s.id, root: root as bigint, frozen: s.vault.frozen, paid: s.vault.paid }, recipient);
    if (await read<boolean>(contracts.vault.contractId, 'is_nullifier_used', [u64(s.id), nativeToScVal(proof.nullifier, { type: 'u256' })])) throw new Error('Esta parte já foi recebida.');
    try { await read<bigint>(s.plan.config.asset, 'balance', [address(recipient)]); }
    catch (e) { if (/#13\b/.test(String(e))) setNeedsTrust(true); throw e; }
    setReady(value); progress('Prova conferida. Revise o valor e a conta antes de assinar.');
  }
  return <section className="section"><p className="eyebrow">Herdeiro</p><h2>A sua parte, só para a sua conta.</h2>
    {!open && <p className="notice">{s.vault.swept ? 'O restante já foi enviado ao espólio. Não há mais partes a receber.' : 'O recebimento só abre depois que o plano é executado.'}</p>}
    <label htmlFor="proof-files">Arquivos da prova: proof.json e public.json</label><input id="proof-files" type="file" multiple accept=".json,application/json" disabled={disabled || !open} onChange={e => void files(e)}/>
    <p>A prova é gerada fora do app, com o seu kit. Não carregue aqui o kit nem o arquivo com o segredo.</p>
    {proof && <p>Prova do plano nº {String(proof.planId)}, para uma parte de {(proof.bps / 100).toLocaleString('pt-BR')}%.</p>}
    {problem && <p className="notice error" role="alert">{problem}</p>}
    <label htmlFor="proof-recipient">Conta que a prova paga</label><input id="proof-recipient" className="identifier" value={recipient} disabled={disabled || !open} placeholder="G…" onChange={e => { setRecipient(e.target.value.trim()); reset(); }}/>
    <p>Qualquer carteira pode assinar e pagar a taxa. O valor só vai para a conta acima.</p>
    {needsTrust && <div className="notice"><p>Esta conta ainda não aceita {s.asset.symbol}.{s.asset.classic && <> Emissor: <span className="identifier">{s.asset.classic.issuer}</span></>}</p>{recipient === wallet && s.asset.classic ? <button type="button" disabled={disabled} onClick={() => void run(async () => { await addTrustline(wallet, s.asset.classic!.code, s.asset.classic!.issuer, progress); setNeedsTrust(false); progress('Trustline criada. Confira a prova novamente.'); })}>Criar trustline</button> : <p>O responsável pela conta precisa criar a trustline antes.</p>}</div>}
    {ready === null ? <button disabled={disabled || !open || !proof || !recipient} onClick={() => void run(check)}>Conferir prova</button>
      : <div className="review"><p>Você vai receber <strong>{money(ready, s.asset.decimals)} {s.asset.symbol}</strong> na conta <span className="identifier">{recipient}</span>.</p><p>Na rede pública ficam visíveis esta conta, a parte e o valor. Os outros herdeiros continuam ocultos.</p><button disabled={disabled || !wallet || !open} onClick={() => void action('claim_zk', claimArgs(recipient, proof!), contracts.vault.contractId)}>{wallet ? 'Receber minha parte' : 'Conecte a Freighter para assinar'}</button></div>}
  </section>;
}
function Create({ wallet, disabled, run, call, progress, complete }: { wallet: string; disabled: boolean; run: (f: () => Promise<void>) => Promise<void>; call: (c: string, m: string, a: Parameters<typeof invoke>[3]) => ReturnType<typeof invoke>; progress: (s: string) => void; complete: (id: string) => Promise<void> }) {
  const [input, setInput] = useState<CreateInput>({ asset: '', value: '', guardians: [''], threshold: 1, inactivity: 90, grace: 30, challenge: 14, trust: '', mode: 'Designated' });
  const [review, setReview] = useState(false);
  const [created, setCreated] = useState(() => localStorage.getItem('colofon:created-plan') || '');
  const [balance, setBalance] = useState('');
  const [token, setToken] = useState<Awaited<ReturnType<typeof assetInfo>> | null>(null);
  const [needsTrust, setNeedsTrust] = useState(false);
  function change<K extends keyof CreateInput>(key: K, value: CreateInput[K]) { setInput(s => ({ ...s, [key]: value })); setReview(false); setBalance(''); setNeedsTrust(false); if (key === 'asset') setToken(null); }
  async function submit() {
    if (!wallet) throw new Error('Conecte a carteira do titular.');
    validateCreate(input, wallet);
    const meta = await assetInfo(input.asset); setToken(meta); amount(input.value, meta.decimals);
    let available: bigint;
    try { available = await read<bigint>(input.asset, 'balance', [address(wallet)]); }
    catch (e) { if (/#13\b/.test(String(e)) && meta.classic) setNeedsTrust(true); throw e; }
    setNeedsTrust(false);
    setBalance(`${money(available, meta.decimals)} ${meta.symbol}`);
    if (available < amount(input.value, meta.decimals)) throw new Error('Sua carteira não tem saldo suficiente para este depósito.');
    if (!review) { setReview(true); progress('Confira o resumo e o saldo antes de criar o plano.'); return; }
    const result = await call(contracts.registry.contractId, 'create_plan', [address(wallet), configScVal(input)]);
    const newId = String(result.value); planId(newId);
    localStorage.setItem('colofon:created-plan', newId); setCreated(newId);
    // Persist and expose the plan before asking for the second signature.
    progress(`Plano nº ${newId} criado. Falta assinar o depósito.`);
    try {
      await call(contracts.vault.contractId, 'deposit', depositArgs(newId, wallet, input.value, meta.decimals));
      localStorage.removeItem('colofon:created-plan');
      await complete(newId); progress('Plano criado e depósito confirmado. Guarde as instruções de entrega.');
    } catch (e) { await complete(newId); throw e; }
  }
  if (created) return <section className="section"><h2>Seu plano já foi criado.</h2><p>Plano nº {created}. Confira o saldo e retome o depósito pelo painel. Não é preciso criar outro plano.</p><button disabled={disabled} onClick={() => void complete(created)}>Abrir o plano nº {created}</button><button className="text-button" disabled={disabled} onClick={() => { localStorage.removeItem('colofon:created-plan'); setCreated(''); }}>Já conferi este plano; criar outro</button></section>;
  return <form className="create-form" onSubmit={e => { e.preventDefault(); void run(submit); }}>
    <fieldset disabled={disabled}><legend>01 · Ativo e depósito</legend><p>Use o contrato SAC do ativo de teste. Confira a identificação e o saldo antes de assinar.</p><label htmlFor="asset">Contrato do ativo na testnet</label><input id="asset" className="identifier" value={input.asset} onChange={e => change('asset', e.target.value.trim())} required placeholder="C…"/><label htmlFor="amount">Valor do depósito</label><input id="amount" inputMode="decimal" value={input.value} onChange={e => change('value', e.target.value)} required placeholder="1000,00"/>{token && <p>Ativo: <strong>{token.symbol}</strong>{token.classic && <> · emissor <span className="identifier">{token.classic.issuer}</span></>}. Qualquer pessoa pode emitir um ativo com o mesmo nome: confira o emissor.</p>}{balance && <p>Saldo disponível: {balance}</p>}{needsTrust && token?.classic && <div className="notice"><p>Sua carteira ainda não aceita este ativo. Confira o emissor acima antes de criar a trustline.</p><button type="button" disabled={!wallet} onClick={() => void run(async () => { await addTrustline(wallet, token.classic!.code, token.classic!.issuer, progress); setNeedsTrust(false); progress('Trustline criada. A carteira ainda precisa ter saldo do ativo antes do depósito.'); })}>Criar trustline</button></div>}</fieldset>
    <fieldset disabled={disabled}><legend>02 · Destino dos ativos</legend><label className="check"><input type="radio" name="destination" checked={input.mode === 'Designated'} onChange={() => change('mode', 'Designated')}/>Conta do espólio, designada depois do óbito</label><label className="check"><input type="radio" name="destination" checked={input.mode === 'Trust'} onChange={() => change('mode', 'Trust')}/>Meu trust · conta fixa</label>{input.mode === 'Trust' && <><label htmlFor="trust">Endereço público da conta do trust</label><input id="trust" value={input.trust} onChange={e => change('trust', e.target.value.trim())} required/></>}<p>A divisão privada entre herdeiros será disponibilizada em uma próxima fase.</p></fieldset>
    <fieldset disabled={disabled}><legend>03 · Pessoas de confiança</legend>{input.guardians.map((g, i) => <div className="guardian-field" key={i}><label htmlFor={'guardian-' + i}>Guardião {i + 1}</label><div className="inline"><input id={'guardian-' + i} className="identifier" required value={g} placeholder="G…" onChange={e => change('guardians', input.guardians.map((v, n) => n === i ? e.target.value.trim() : v))}/>{input.guardians.length > 1 && <button type="button" className="secondary" aria-label={'Remover guardião ' + (i + 1)} onClick={() => change('guardians', input.guardians.filter((_, n) => n !== i))}>Remover</button>}</div></div>)}<button type="button" className="secondary" disabled={input.guardians.length >= 10} onClick={() => change('guardians', [...input.guardians, ''])}>Adicionar guardião</button><label htmlFor="threshold">Confirmações necessárias</label><input id="threshold" type="number" min="1" max={input.guardians.length} value={input.threshold} onChange={e => change('threshold', Number(e.target.value))} required/><p>Os guardiões não movimentam os ativos.</p></fieldset>
    <fieldset disabled={disabled}><legend>04 · Prazos em dias</legend><div className="periods">{([['inactivity', 'Check-in a cada'], ['grace', 'Carência'], ['challenge', 'Contestação do espólio']] as const).map(([key, label]) => <div key={key}><label htmlFor={key}>{label}</label><input id={key} type="number" min="1" max="3650" value={input[key]} onChange={e => change(key, Number(e.target.value))} required/></div>)}</div></fieldset>
    <section className="review"><p className="eyebrow">Revisar e assinar</p><h2>Seu plano, em palavras.</h2><p>Se você ficar {input.inactivity} dias sem fazer check-in, pode ser aberta uma carência de {input.grace} dias. Depois desse prazo, com {input.threshold} de {input.guardians.length} guardiões confirmando o falecimento, o cofre será liberado {input.mode === 'Trust' ? 'para a conta fixa do trust.' : `para o espólio que os guardiões designarem, após ${input.challenge} dias de contestação.`}</p>{token && <p>Depósito em <strong>{token.symbol}</strong>{token.classic && <> do emissor <span className="identifier">{token.classic.issuer}</span></>}.</p>}<p>Serão duas assinaturas: criar o plano e depositar. A Freighter mostra a taxa antes de cada assinatura. Se o depósito falhar, seu plano continuará existindo sem esse depósito.</p><button disabled={disabled || !wallet}>{!wallet ? 'Conecte a Freighter para continuar' : review ? 'Criar plano e depositar' : 'Conferir dados do plano'}</button></section>
  </form>;
}
type EventRow = { id: string; ledger: number; name: string; tx_hash?: string; closed_at?: string; data: unknown };
function History({ id }: { id: string }) {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    setEvents(null); setFailed(false);
    const timeout = setTimeout(() => controller.abort(), 10000);
    fetch(`${import.meta.env.VITE_KEEPER_API || '/api'}/plans/${id}/events`, { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(rows => { if (!Array.isArray(rows)) throw new Error(); if (active) setEvents(rows); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [id]);
  const names: Record<string, string> = { plan_created: 'Plano criado', deposited: 'Depósito no cofre', withdrawn: 'Saque do cofre', checked_in: 'Check-in realizado', grace_started: 'Carência aberta', death_confirmed: 'Falecimento confirmado por guardião', executed: 'Plano executado', released: 'Cofre liberado', estate_proposed: 'Conta do espólio proposta', estate_approved: 'Proposta aprovada por guardião', estate_contested: 'Proposta contestada', claimed_estate: 'Pagamento ao espólio', claimed_zk: 'Parte recebida', swept: 'Restante enviado ao espólio', revoked: 'Plano encerrado', plan_updated: 'Plano atualizado' };
  return <section className="section history"><p className="eyebrow">Registros da rede</p><h2>O caminho até aqui.</h2>{failed ? <p className="notice">O histórico está indisponível. O resumo acima foi consultado diretamente nos contratos; tente consultar o histórico novamente mais tarde.</p> : events === null ? <p role="status">Consultando o histórico…</p> : !events.length ? <p>Nenhum evento foi encontrado pelo indexador. Isso não significa que o plano não tenha histórico na rede.</p> : <ol>{events.map(e => <li key={e.id}><span className="event-date">{e.closed_at ? new Date(e.closed_at).toLocaleString('pt-BR') : `Ledger ${e.ledger}`}</span><div><h3>{names[e.name] || 'Evento do contrato'}</h3>{e.tx_hash && /^[a-f\d]{64}$/i.test(e.tx_hash) ? <Tx hash={e.tx_hash}/> : <a href={`https://stellar.expert/explorer/testnet/ledger/${e.ledger}`} target="_blank" rel="noreferrer">Ver ledger {e.ledger} ↗</a>}</div></li>)}</ol>}<p className="privacy">O histórico depende da cobertura do indexador e pode estar incompleto.</p></section>;
}
export { App, PlanSummary, Owner, Guardian, Estate, Receive, Heir, Create };
if (typeof document !== 'undefined') createRoot(document.getElementById('root')!).render(<App/>);
