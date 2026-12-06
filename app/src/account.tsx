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
    <div>
      <strong>{L('Plano nº', 'Plan no.')} {g.id}</strong> <span className="status-chip">{stateName(g.state)}</span> {g.roles.map((r) => <span key={r} className="role-chip">{roleName(r)}</span>)}
      <small>{g.deadline && <>{g.state === 0 ? L('Sinal de vida até', 'Check-in by') : L('Prazo de espera até', 'Grace until')} {when(g.deadline)}. </>}{guardian && g.state === 1 && <>{g.confirmed} {L('de', 'of')} {g.threshold} {L('guardiões confirmaram.', 'guardians confirmed.')}</>}</small>
      {g.action && <small role="status"><b>{L('Precisa da sua ação:', 'Needs your action:')}</b> {actionText(g)}</small>}
    </div>
    <div className="card-actions">
      {owner && g.ownerAction && <button disabled={disabled} onClick={() => a.checkIn(id)}>{L(`Dar o sinal de vida (plano nº ${g.id})`, `Give sign of life (plan no. ${g.id})`)}</button>}
      {guardian && g.action === 'confirm' && <button className="danger" disabled={disabled} onClick={() => a.open('confirmar', id)}>{L('Revisar e confirmar', 'Review and confirm')}</button>}
      {owner && <button className="secondary" disabled={disabled} onClick={() => a.open('titular', id)}>{L('Abrir como titular', 'Open as owner')}</button>}
      {guardian && !(g.action === 'confirm') && <button className="secondary" disabled={disabled} onClick={() => a.open('confirmar', id)}>{L('Abrir como guardião', 'Open as guardian')}</button>}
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
    <h2>{L('Como herdeiro: planos que eu adicionei', 'As heir: plans I added')}</h2>
    <p>{L('A rede não mostra a quais planos você pertence: isso protege a sua parte. Esta lista fica só neste navegador. O número do plano está na carta que você recebeu.', 'The network does not show which plans you belong to: that protects your share. This list stays in this browser only. The plan number is in the letter you received.')}</p>
    <div className="notice"><strong>{L('Seu endereço para receber', 'Your address to receive')}</strong><p className="identifier">{wallet}</p>
      <button className="text-button" onClick={() => void navigator.clipboard?.writeText(wallet)}>{L('Copiar endereço', 'Copy address')}</button>
      <p>{L('Envie este endereço a quem prepara o seu kit, antes de qualquer coisa. O valor só chega a esta conta; trocar de carteira depois inutiliza o kit.', 'Send this address to whoever prepares your kit, before anything else. The funds only go to this account; switching wallets later makes the kit useless.')}</p></div>
    {!ids.length ? <p className="empty">{L('Você ainda não adicionou um plano.', 'You have not added a plan yet.')}</p> : <ul className="account-list">{ids.map((id) => {
      const s = snaps[id];
      return <li key={id} className="account-card"><div><strong>{L('Plano nº', 'Plan no.')} {id}</strong> · {!s ? L('consultando…', 'loading…') : s === 'missing' ? L('indisponível agora', 'unavailable now') : <span>{paid(s) ? L('Pago', 'Paid') : stateName(s.status.state)}</span>}
        {s && s !== 'missing' && s.status.state === 2 && s.vault.released && !paid(s) && <small role="status"><b>{L('Pronto para receber.', 'Ready to claim.')}</b></small>}</div>
        <button onClick={() => open('parte', id)}>{s && s !== 'missing' && s.status.state === 2 && s.vault.released && !paid(s) ? L('Receber', 'Claim') : L('Abrir', 'Open')}</button>
        <button className="text-button" onClick={() => setIds(removeHeirPlan(localStorage, wallet, id))}>{L('Remover da lista', 'Remove from the list')}</button></li>;
    })}</ul>}
    <label htmlFor="heir-add">{L('Adicionar o número do plano', 'Add the plan number')}</label>
    <input id="heir-add" inputMode="numeric" value={text} onChange={(e) => { setText(e.target.value.replace(/\D/g, '')); setError(''); }}/>
    <button disabled={!text} onClick={() => void add()}>{L('Adicionar', 'Add')}</button>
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
  return <>
    <section className="section dashboard">
      <p className="eyebrow">{L('Painel', 'Dashboard')} · <span className="identifier">{short(wallet)}</span></p>
      <h2>{L('O que você quer fazer?', 'What would you like to do?')}</h2>
      <div className="tiles">
        <div className="tile"><h3>{L('Criar um plano', 'Create a plan')}</h3><p>{L('Deixe a herança em ordem, em vida, sem entregar suas chaves.', 'Arrange your inheritance in life, without handing over your keys.')}</p><button disabled={disabled} onClick={create}>{L('Criar plano', 'Create plan')}</button></div>
        <div className="tile"><h3>{L('Consultar um plano', 'Look up a plan')}</h3><p>{L('Veja o estado e o histórico de qualquer plano pelo número.', 'See the state and history of any plan by its number.')}</p>
          <label htmlFor="dash-lookup">{L('Número do plano', 'Plan number')}</label><input id="dash-lookup" inputMode="numeric" value={lookup} onChange={(e) => setLookup(e.target.value.replace(/\D/g, ''))}/>
          <button disabled={disabled || !lookup} onClick={() => open('publico', lookup)}>{L('Consultar', 'Look up')}</button></div>
        <ReportByNumber/>
      </div>
      {keeperDown && !failed && <p className="notice">{L(`O serviço de listas está fora do ar. Estes dados foram lidos direto da rede e cobrem só os ${CHAIN_PLANS} planos mais novos; se o seu for mais antigo, abra-o pelo número em “Consultar um plano”. Os avisos por e-mail também podem atrasar.`, `The listing service is down. This data was read straight from the network and covers only the ${CHAIN_PLANS} newest plans; if yours is older, open it by number in “Look up a plan”. E-mail notices may also be delayed.`)}</p>}
      {failed && <p className="notice" role="alert">{L('Não foi possível ler os planos agora, nem pelo serviço de listas nem pela rede.', 'Plans could not be read now, neither from the listing service nor from the network.')} <button className="text-button" onClick={() => setRound((n) => n + 1)}>{L('Atualizar', 'Refresh')}</button></p>}
      {entries === null && !failed && <p role="status">{L('Consultando seus planos…', 'Loading your plans…')}</p>}
      {entries !== null && <>
        {urgent.length > 0 && <div className="notice urgent"><strong>{L(`Precisa da sua ação (${urgent.length})`, `Needs your action (${urgent.length})`)}</strong><ul className="account-list">{urgent.map((g) => <PlanCard key={g.id} g={g} a={a} disabled={disabled}/>)}</ul></div>}
        <h3>{L('Seus planos', 'Your plans')}</h3>
        {rest.length ? <ul className="account-list">{rest.map((g) => <PlanCard key={g.id} g={g} a={a} disabled={disabled}/>)}</ul>
          : !urgent.length && <p className="empty">{L('Nenhum plano em que esta carteira seja titular ou guardiã. Se você criou ou recebeu um plano com outra carteira, troque de carteira. Para criar o primeiro, use “Criar plano” acima.', 'No plan where this wallet is the owner or a guardian. If you created or were given a plan with another wallet, switch wallets. To create your first, use “Create plan” above.')}</p>}
        <p className="privacy">{L(`Atualizado às ${new Date(stamp).toLocaleTimeString(locale())}. Mostramos até ${MAX_DETAILS} planos.`, `Updated at ${new Date(stamp).toLocaleTimeString(locale())}. Up to ${MAX_DETAILS} plans are shown.`)} <button className="text-button" onClick={() => setRound((n) => n + 1)}>{L('Atualizar', 'Refresh')}</button></p>
      </>}
    </section>
    <HeirList wallet={wallet} open={open}/>
  </>;
}
