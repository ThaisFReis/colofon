import { useEffect, useState } from 'react';
import { L, locale } from './i18n.ts';
import { KEEPER_API, keeperPost } from './notices.ts';
import { loadPlan } from './chain';
import { addHeirPlan, candidates, entriesFor, findLastId, groupEntries, heirPlans, MAX_DETAILS, removeHeirPlan, toDetail, type Entry, type Group, type PlanDetail, type PlanRow } from './account.ts';
import { paid, planId, short, stateName, type Snapshot } from './domain';

const CHAIN_PLANS = 20;
type Open = (view: 'titular' | 'confirmar' | 'parte' | 'publico', id: string) => void;
type Actions = { open: Open; create: () => void; checkIn: (id: string) => void };
const when = (t: number | null) => t ? new Date(t * 1000).toLocaleDateString(locale()) : '—';
const roleName = (r: string) => r === 'owner' ? L('Titular', 'Owner') : L('Guardião', 'Guardian');
function actionText(g: Group) {
  return g.action === 'confirm' ? L('Você ainda não confirmou o falecimento. Só confirme se tiver certeza.', 'You have not confirmed the death yet. Only confirm if you are certain.')
    : g.ownerAction === 'grace' ? L('Há um prazo de espera aberto. Dê o sinal de vida para cancelá-lo.', 'A grace period is open. Give your sign of life to cancel it.')
    : L('O prazo do sinal de vida está perto.', 'The sign-of-life deadline is close.');
}

function PlanCard({ g, a, disabled }: { g: Group; a: Actions; disabled: boolean }) {
  const owner = g.roles.includes('owner'), guardian = g.roles.includes('guardian');
  const id = String(g.id);
  return <li className={g.action ? 'account-card needs-action' : 'account-card'}>
    <div className="plan-card-content">
      <div className="plan-card-heading"><strong>{L('Plano nº', 'Plan no.')} {g.id}</strong><span className={'status-chip state-' + g.state}>{stateName(g.state)}</span></div>
      <p className="plan-card-role">{L('Seu papel neste plano', 'Your role in this plan')}<span>{g.roles.map(roleName).join(' · ')}</span></p>
      {g.deadline && <div className="plan-card-deadline"><span>{g.state === 0 ? L('Próximo sinal de vida até', 'Next check-in by') : L('Prazo de espera até', 'Grace period until')}</span><strong>{when(g.deadline)}</strong></div>}
      {guardian && g.state === 1 && <p className="plan-card-confirmations">{g.confirmed} {L('de', 'of')} {g.threshold} {L('guardiões confirmaram.', 'guardians confirmed.')}</p>}
      {g.action && <p className="plan-card-alert" role="status"><b>{L('Precisa da sua atenção', 'Needs your attention')}</b>{actionText(g)}</p>}
    </div>
    <div className="card-actions">
      {owner && g.ownerAction && <button disabled={disabled} onClick={() => a.checkIn(id)}>{L('Dar sinal de vida', 'Give sign of life')}</button>}
      {guardian && g.action === 'confirm' && <button className="danger" disabled={disabled} onClick={() => a.open('confirmar', id)}>{L('Revisar e confirmar', 'Review and confirm')}</button>}
      {owner && <button className={g.ownerAction ? "secondary" : "plan-card-primary"} disabled={disabled} onClick={() => a.open('titular', id)}>{L('Abrir como titular', 'Open as owner')}</button>}
      {guardian && !(g.action === 'confirm') && <button className={owner ? "secondary" : "plan-card-primary"} disabled={disabled} onClick={() => a.open('confirmar', id)}>{L('Abrir como guardião', 'Open as guardian')}</button>}
    </div>
  </li>;
}

/** Anyone may report: it only e-mails the contacts that owner and guardians confirmed. */
function ReportByNumber() {
  const [n, setN] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const send = () => { setState('sending'); setError(''); keeperPost(`/plans/${n}/report-death`).then(() => setState('sent'), (e) => { setError(e instanceof Error ? e.message : String(e)); setState('idle'); }); };
  return <div className="tile">
    <h3>{L('Comunicar um falecimento', 'Report a death')}</h3>
    <p>{L('Só avisa por e-mail o titular e os guardiões. Não confirma nada nem libera ativos.', 'It only e-mails the owner and the guardians. It confirms nothing and releases no assets.')}</p>
    <label htmlFor="report-n">{L('Número do plano', 'Plan number')}</label>
    <input id="report-n" inputMode="numeric" value={n} onChange={(e) => { setN(e.target.value.replace(/\D/g, '')); setState('idle'); setError(''); }}/>
    <button disabled={!n || state !== 'idle'} onClick={send}>{state === 'sent' ? L('Aviso enviado', 'Notice sent') : L('Comunicar o falecimento', 'Report the death')}</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

function HeirList({ wallet, open }: { wallet: string; open: Open }) {
  const [ids, setIds] = useState(() => heirPlans(localStorage, wallet));
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [snaps, setSnaps] = useState<Record<string, Snapshot | 'missing'>>({});
  useEffect(() => { setIds(heirPlans(localStorage, wallet)); }, [wallet]);
  useEffect(() => {
    let live = true;
    for (const id of ids) loadPlan(id).then((s) => live && setSnaps((m) => ({ ...m, [id]: s })), () => live && setSnaps((m) => ({ ...m, [id]: 'missing' })));
    return () => { live = false; };
  }, [ids.join(',')]);
  const add = async () => {
    setError('');
    try { planId(text); await loadPlan(text); setIds(addHeirPlan(localStorage, wallet, text)); setText(''); }
    catch { setError(L(`Não encontramos o plano nº ${text} na rede de testes. Confira o número.`, `We did not find plan no. ${text} on the test network. Check the number.`)); }
  };
  return <section className="section account-block">
    <p className="eyebrow">{L('Herdeiro', 'Heir')}</p>
    <h2>{L('Planos recebidos como herdeiro', 'Plans received as heir')}</h2>
    <p>{L('A rede não mostra a quais planos você pertence: isso protege a sua parte. Esta lista fica só neste navegador. O número do plano está na carta que você recebeu.', 'The network does not show which plans you belong to: that protects your share. This list stays in this browser only. The plan number is in the letter you received.')}</p>
    <div className="notice"><strong>{L('Seu endereço para receber', 'Your address to receive')}</strong><div className="address-row"><span className="identifier">{wallet}</span>
      <button className="secondary" onClick={() => void navigator.clipboard?.writeText(wallet)}>{L('Copiar', 'Copy')}</button></div>
      <p>{L('Envie este endereço a quem prepara o seu kit, antes de qualquer coisa. O valor só chega a esta conta; trocar de carteira depois inutiliza o kit.', 'Send this address to whoever prepares your kit, before anything else. The funds only go to this account; switching wallets later makes the kit useless.')}</p></div>
    {!ids.length ? <p className="empty">{L('Você ainda não adicionou um plano.', 'You have not added a plan yet.')}</p> : <ul className="account-list">{ids.map((id) => {
      const s = snaps[id];
      return <li key={id} className="account-card"><div><strong>{L('Plano nº', 'Plan no.')} {id}</strong> · {!s ? L('consultando…', 'loading…') : s === 'missing' ? L('indisponível agora', 'unavailable now') : <span>{paid(s) ? L('Pago', 'Paid') : stateName(s.status.state)}</span>}
        {s && s !== 'missing' && s.status.state === 2 && s.vault.released && !paid(s) && <small role="status"><b>{L('Pronto para receber.', 'Ready to claim.')}</b></small>}</div>
        <div className="card-actions"><button onClick={() => open('parte', id)}>{s && s !== 'missing' && s.status.state === 2 && s.vault.released && !paid(s) ? L('Receber', 'Claim') : L('Abrir', 'Open')}</button>
        <button className="text-button" onClick={() => setIds(removeHeirPlan(localStorage, wallet, id))}>{L('Remover da lista', 'Remove from the list')}</button></div></li>;
    })}</ul>}
    <label htmlFor="heir-add">{L('Adicionar o número do plano', 'Add the plan number')}</label>
    <div className="inline heir-add"><input id="heir-add" inputMode="numeric" value={text} onChange={(e) => { setText(e.target.value.replace(/\D/g, '')); setError(''); }}/>
    <button disabled={!text} onClick={() => void add()}>{L('Adicionar', 'Add')}</button></div>
    {error && <p role="alert">{error}</p>}
    <p className="privacy">{L('Para assinar e receber, use um computador.', 'To sign and receive, use a computer.')}</p>
  </section>;
}

export function Account({ wallet, connect, open, create, checkIn, reload, disabled }: { wallet: string; connect: () => void; open: Open; create: () => void; checkIn: (id: string) => void; reload: string; disabled: boolean }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [keeperDown, setKeeperDown] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [round, setRound] = useState(0);
  const [failed, setFailed] = useState(false);
  const [lookup, setLookup] = useState('');
  const a: Actions = { open, create, checkIn };
  useEffect(() => {
    if (!wallet) return;
    let live = true; setEntries(null); setKeeperDown(false); setFailed(false);
    (async () => {
      // Without the keeper: probe the chain for the newest plans and read them directly (slower, newest only).
      const fromChain = async () => {
        const exists = (id: number) => loadPlan(String(id)).then(() => true, (e) => { if (/#202\b/.test(String(e))) return false; throw e; });
        const last = await findLastId(exists);
        const ids = Array.from({ length: Math.min(CHAIN_PLANS, last) }, (_, i) => last - i);
        const snaps = await Promise.all(ids.map((id) => loadPlan(String(id)).catch(() => null)));
        return snaps.filter((x): x is Snapshot => !!x).map((x) => toDetail(Number(x.id), x.plan, x.status));
      };
      try {
        const rows = await (await fetch(`${KEEPER_API}/plans`)).json() as PlanRow[];
        if (!Array.isArray(rows)) throw new Error('keeper');
        const ids = candidates(rows, wallet);
        const details = (await Promise.all(ids.map((id) => fetch(`${KEEPER_API}/plans/${id}`).then((r) => r.ok ? r.json() as Promise<PlanDetail> : null).catch(() => null)))).filter((d): d is PlanDetail => !!d);
        if (live) { setEntries(entriesFor(details, wallet, Math.floor(Date.now() / 1000))); setStamp(Date.now()); }
      } catch {
        try { const details = await fromChain(); if (live) { setKeeperDown(true); setEntries(entriesFor(details, wallet, Math.floor(Date.now() / 1000))); setStamp(Date.now()); } }
        catch { if (live) { setKeeperDown(true); setEntries(null); setFailed(true); } }
      }
    })();
    return () => { live = false; };
  }, [wallet, round, reload]);
  if (!wallet) return <section className="section"><p className="eyebrow">{L('Minha conta', 'My account')}</p><h2>{L('Conecte para ver seus planos.', 'Connect to see your plans.')}</h2><p>{L('Não há senha nem cadastro por e-mail: conecte a carteira e veja os planos em que ela tem um papel. Se você só tem uma frase de recuperação, importe-a na própria carteira, nunca aqui.', 'There is no password or e-mail sign-up: connect your wallet and see the plans where it has a role. If you only have a recovery phrase, import it in the wallet itself, never here.')}</p><button disabled={disabled} onClick={connect}>{L('Conectar carteira', 'Connect wallet')}</button></section>;
  const groups = groupEntries(entries ?? []);
  const urgent = groups.filter((g) => g.action), rest = groups.filter((g) => !g.action);
  // A degraded read that found nothing proves nothing: do not offer "create the first plan" on top of it.
  const unreliableEmpty = keeperDown && !failed && entries !== null && !groups.length;
  return <>
    <section className="section dashboard">
      <div className="dash-head">
        <div><p className="eyebrow">{L('Painel', 'Dashboard')} · <span className="identifier">{short(wallet)}</span></p><h2>{L('Seus planos', 'Your plans')}</h2></div>
        <button disabled={disabled} onClick={create}>{L('Criar plano', 'Create plan')}</button>
      </div>
      {unreliableEmpty && <div className="notice error" role="alert"><p><strong>{L('Não deu para carregar seus planos.', 'We could not load your plans.')}</strong></p><p>{L('Isso não quer dizer que você não tenha planos. Tente de novo em instantes ou abra um plano pelo número em “Consultar um plano”.', 'That does not mean you have no plans. Try again in a moment or open a plan by number in “Look up a plan”.')}</p><button className="secondary" disabled={disabled} onClick={() => setRound(r => r + 1)}>{L('Tentar de novo', 'Try again')}</button></div>}
      {keeperDown && !failed && !unreliableEmpty && <div className="notice"><p>{L(`Não conseguimos carregar a lista completa agora. Mostrando os ${CHAIN_PLANS} planos mais recentes. Para um plano mais antigo, use “Consultar um plano”.`, `We could not load the full list right now. Showing the ${CHAIN_PLANS} most recent plans. For an older plan, use “Look up a plan”.`)}</p><p>{L('Os avisos por e-mail podem demorar até o serviço voltar.', 'E-mail notices may be delayed until the service is back.')}</p><button className="secondary" disabled={disabled} onClick={() => setRound(r => r + 1)}>{L('Tentar de novo', 'Try again')}</button></div>}
      {failed && <p className="notice" role="alert">{L('Não foi possível carregar seus planos agora. Confira a internet e tente atualizar, ou abra um plano pelo número em “Consultar um plano”.', 'Your plans could not be loaded right now. Check your connection and try refreshing, or open a plan by number in “Look up a plan”.')} <button className="text-button" onClick={() => setRound((n) => n + 1)}>{L('Atualizar', 'Refresh')}</button></p>}
      {entries === null && !failed && <p role="status">{L('Consultando seus planos…', 'Loading your plans…')}</p>}
      {entries !== null && !unreliableEmpty && <>
        {urgent.length > 0 && <div className="notice urgent"><strong>{L(`Precisa da sua ação (${urgent.length})`, `Needs your action (${urgent.length})`)}</strong><ul className="account-list">{urgent.map((g) => <PlanCard key={g.id} g={g} a={a} disabled={disabled}/>)}</ul></div>}
        {urgent.length > 0 && rest.length > 0 && <h3>{L('Outros planos', 'Other plans')}</h3>}
        {rest.length ? <ul className="account-list">{rest.map((g) => <PlanCard key={g.id} g={g} a={a} disabled={disabled}/>)}</ul>
          : !urgent.length && <div className="empty"><p>{L('Nenhum plano em que esta carteira seja titular ou guardiã. Se você criou ou recebeu um plano com outra carteira, troque de carteira.', 'No plan where this wallet is the owner or a guardian. If you created or were given a plan with another wallet, switch wallets.')}</p><button disabled={disabled} onClick={create}>{L('Criar o primeiro plano', 'Create your first plan')}</button></div>}
        <p className="privacy">{L(`Atualizado às ${new Date(stamp).toLocaleTimeString(locale())}. `, `Updated at ${new Date(stamp).toLocaleTimeString(locale())}.`)} <button className="text-button" onClick={() => setRound((n) => n + 1)}>{L('Atualizar', 'Refresh')}</button></p>
      </>}
      <section className="tools" aria-labelledby="account-tools-title">
        <p className="eyebrow">{L('Outros caminhos', 'Other paths')}</p><h3 id="account-tools-title">{L('Consultar ou comunicar', 'Look up or report')}</h3>
        <div className="tiles">
          <div className="tile"><h3>{L('Consultar um plano', 'Look up a plan')}</h3><p>{L('Veja o estado e o histórico de qualquer plano pelo número.', 'See the state and history of any plan by its number.')}</p>
            <label htmlFor="dash-lookup">{L('Número do plano', 'Plan number')}</label>
            <div className="inline"><input id="dash-lookup" inputMode="numeric" value={lookup} onChange={(e) => setLookup(e.target.value.replace(/\D/g, ''))}/><button disabled={disabled || !lookup} onClick={() => open('publico', lookup)}>{L('Consultar', 'Look up')}</button></div></div>
          <ReportByNumber/>
        </div>
      </section>
    </section>
    <HeirList wallet={wallet} open={open}/>
  </>;
}
