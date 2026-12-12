import { useEffect, useState } from 'react';
import { HelpLink } from './support';
import { L, locale } from './i18n.ts';
import { KEEPER_API, keeperPost } from './notices.ts';
import { loadPlan } from './chain';
import { addHeirPlan, candidates, readDetails, entriesFor, findLastId, groupEntries, heirPlans, MAX_DETAILS, removeHeirPlan, toDetail, type Entry, type Group, type PlanRow } from './account.ts';
import { paid, planId, short, stateName, type Snapshot } from './domain';
import { MAX_WALLETS, linkWallet, unlinkWallet, saveProfile, type Profile } from './profile.ts';
import { createPasskey, passkeySupported } from './passkey.ts';

const CHAIN_PLANS = 20;
type Open = (view: 'titular' | 'confirmar' | 'parte' | 'publico', id: string) => void;
type Actions = { open: Open; create: () => void; checkIn: (id: string) => void };
const when = (t: number | null) => t ? new Date(t * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '—';
const roleName = (r: string) => r === 'owner' ? L('Titular', 'Owner') : L('Guardião', 'Guardian');
function PlanCard({ g, a, disabled, signer }: { g: Group; a: Actions; disabled: boolean; signer: string }) {
  const owner = g.roles.includes('owner'), guardian = g.roles.includes('guardian');
  const id = String(g.id);
  // The plan may belong to another linked wallet: reading is free, signing needs that wallet connected.
  const canCheckIn = g.ownerWallet === signer;
  return <li className={g.action ? 'account-card needs-action' : 'account-card'}>
    <div className="plan-card-content">
      <div className="plan-card-heading"><strong>{L('Plano nº', 'Plan no.')} {g.id}</strong><span className={'status-chip state-' + g.state}>{stateName(g.state)}</span></div>
      {g.deadline !== null && <div className="plan-card-deadline"><span>{g.state === 0 ? (owner ? L('Próximo sinal de vida até', 'Next check-in by') : L('Sinal de vida do titular até', 'Owner check-in by')) : L('Prazo de espera até', 'Grace period until')}</span><strong>{when(g.deadline)}</strong></div>}
      {guardian && g.state === 1 && <p className="plan-card-confirmations">{g.confirmed} {L('de', 'of')} {g.threshold} {L('guardiões confirmaram.', 'guardians confirmed.')}</p>}
      {g.ownerAction === 'grace' && <p>{L('Seu sinal de vida cancela o prazo de espera.', 'Your check-in cancels the grace period.')}</p>}
      {g.guardianPending && <p>{L('O plano está em espera. Revise a situação antes de decidir se deve confirmar o falecimento.', 'The plan is in its grace period. Review the situation before deciding whether to confirm the death.')}</p>}
      <p className="plan-card-role">{L('Seu papel neste plano', 'Your role in this plan')}<span>{g.roles.map(roleName).join(' · ')}</span></p>
    </div>
    <div className="card-actions">
      {g.ownerAction && !canCheckIn && <p className="plan-card-alert" role="note">{L('Para assinar, conecte a carteira', 'To sign, connect the wallet')} <span className="identifier">{short(g.ownerWallet ?? '')}</span>. <HelpLink/></p>}
      {owner && g.ownerAction && <button disabled={disabled || !canCheckIn} onClick={() => a.checkIn(id)}>{L('Dar sinal de vida', 'Give sign of life')}</button>}
      {g.guardianPending && <button className={g.ownerAction ? "secondary" : undefined} disabled={disabled} onClick={() => a.open('confirmar', id)}>{L('Revisar comunicação', 'Review notice')}</button>}
      {owner && <button className={g.ownerAction ? "secondary" : "plan-card-primary"} disabled={disabled} onClick={() => a.open('titular', id)}>{(guardian ? L('Abrir como titular', 'Open as owner') : L('Ver detalhes do plano', 'View plan details'))}</button>}
      {guardian && !g.guardianPending && <button className={owner ? "secondary" : "plan-card-primary"} disabled={disabled} onClick={() => a.open('confirmar', id)}>{L('Abrir como guardião', 'Open as guardian')}</button>}
    </div>
  </li>;
}

/** The account: wallets linked in this browser, and an optional passkey that locks them. */
function WalletsPanel({ wallet, profile, setProfile }: { wallet: string; profile: Profile; setProfile: (p: Profile) => void }) {
  const [error, setError] = useState('');
  const save = (p: Profile) => { saveProfile(localStorage, p); setProfile(p); setError(''); };
  const link = () => {
    const r = linkWallet(profile, wallet);
    if (r.ok) save(r.profile);
    else setError(r.reason === 'duplicate' ? L('Esta carteira já está vinculada.', 'This wallet is already linked.') : r.reason === 'limit' ? L(`O limite é de ${MAX_WALLETS} carteiras.`, `The limit is ${MAX_WALLETS} wallets.`) : L('Conecte uma carteira Stellar para vincular.', 'Connect a Stellar wallet to link it.'));
  };
  const addPasskey = async () => {
    try { save({ ...profile, credentialId: await createPasskey(L('Conta Colofon', 'Colofon account')) }); }
    catch { setError(L('Não foi possível criar a passkey. Tente de novo ou use outro aparelho.', 'The passkey could not be created. Try again or use another device.')); }
  };
  const linked = profile.wallets.includes(wallet);
  return <section className="section account-block" aria-labelledby="wallets-title">
    <p className="eyebrow">{L('Conta', 'Account')}</p>
    <h2 id="wallets-title">{L('Carteiras desta conta', 'Wallets in this account')}</h2>
    <p>{L('Vincule mais de uma carteira para ver todos os seus planos num só lugar. Para trocar de carteira, use “Trocar” no topo da página. Assinar continua sendo sempre com a carteira de cada papel.', 'Link more than one wallet to see all your plans in one place. To switch wallets, use “Switch” at the top of the page. Signing is always done with the wallet that holds each role.')}</p>
    {!profile.wallets.length ? <p className="empty">{L('Nenhuma carteira vinculada ainda.', 'No wallet linked yet.')}</p> : <ul className="account-list">{profile.wallets.map((w) => <li key={w} className="account-card"><div><span className="identifier">{short(w)}</span> {w === wallet && <span className="role-chip">{L('Conectada agora', 'Connected now')}</span>}</div><div className="card-actions"><button className="text-button" onClick={() => save(unlinkWallet(profile, w))} aria-label={L('Desvincular ', 'Unlink ') + short(w)}>{L('Desvincular', 'Unlink')}</button></div></li>)}</ul>}
    {wallet && !linked && <button onClick={link}>{L('Vincular a carteira conectada', 'Link the connected wallet')} ({short(wallet)})</button>}
    {error && <p role="alert" className="field-error">{error}</p>}
    <h3>{L('Passkey', 'Passkey')}</h3>
    {!passkeySupported() ? <p className="privacy">{L('Este navegador não oferece passkey.', 'This browser does not offer passkeys.')}</p>
      : profile.credentialId ? <p>{L('Passkey ativa neste aparelho: a lista de carteiras só abre depois da sua biometria ou PIN.', 'Passkey active on this device: the wallet list only opens after your biometrics or PIN.')} <button className="text-button" onClick={() => save({ ...profile, credentialId: undefined })}>{L('Remover a passkey', 'Remove the passkey')}</button></p>
      : <><p>{L('Proteja a entrada nesta conta com a biometria ou o PIN do aparelho.', 'Protect entry to this account with the device biometrics or PIN.')}</p><button className="secondary" disabled={!profile.wallets.length} onClick={() => void addPasskey()}>{L('Criar passkey neste aparelho', 'Create a passkey on this device')}</button>{!profile.wallets.length && <p className="privacy">{L('Vincule uma carteira primeiro.', 'Link a wallet first.')}</p>}</>}
    <p className="privacy">{L('A lista e a passkey ficam só neste navegador; nenhum servidor sabe quais carteiras são suas. A passkey é uma trava de acesso: ela não assina transações e não substitui a carteira. Em outro aparelho, vincule de novo.', 'The list and the passkey stay in this browser only; no server knows which wallets are yours. The passkey is an access lock: it does not sign transactions or replace the wallet. On another device, link again.')}</p>
  </section>;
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
    <input id="report-n" placeholder={L("Ex.: 12", "e.g. 12")} inputMode="numeric" value={n} onChange={(e) => { setN(e.target.value.replace(/\D/g, '')); setState('idle'); setError(''); }}/>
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
    {!ids.length ? <p className="empty">{L('Você ainda não adicionou um plano.', 'You have not added a plan yet.')}</p> : <ul className="account-list">{ids.map((id) => {
      const s = snaps[id];
      return <li key={id} className="account-card"><div><strong>{L('Plano nº', 'Plan no.')} {id}</strong> · {!s ? L('consultando…', 'loading…') : s === 'missing' ? L('indisponível agora', 'unavailable now') : <span>{paid(s) ? L('Pago', 'Paid') : stateName(s.status.state)}</span>}
        {s && s !== 'missing' && s.status.state === 2 && s.vault.released && !paid(s) && <small role="status"><b>{L('Pronto para receber.', 'Ready to claim.')}</b></small>}</div>
        <div className="card-actions"><button onClick={() => open('parte', id)}>{s && s !== 'missing' && s.status.state === 2 && s.vault.released && !paid(s) ? L('Receber', 'Claim') : L('Ver plano recebido', 'View received plan')}</button>
        <button className="text-button" onClick={() => setIds(removeHeirPlan(localStorage, wallet, id))}>{L('Remover da lista', 'Remove from the list')}</button></div></li>;
    })}</ul>}
    <div className="notice"><strong>{L('Seu endereço para receber', 'Your address to receive')}</strong><div className="address-row"><span className="identifier">{wallet}</span>
      <button className="secondary" onClick={() => void navigator.clipboard?.writeText(wallet)}>{L('Copiar', 'Copy')}</button></div>
      <p>{L('Envie este endereço a quem prepara o seu kit, antes de qualquer coisa. O valor só chega a esta conta; trocar de carteira depois inutiliza o kit.', 'Send this address to whoever prepares your kit, before anything else. The funds only go to this account; switching wallets later makes the kit useless.')}</p></div>
    <label htmlFor="heir-add">{L('Adicionar o número do plano', 'Add the plan number')}</label>
    <div className="inline heir-add"><input id="heir-add" placeholder={L("Número da carta", "Number in your letter")} inputMode="numeric" value={text} onChange={(e) => { setText(e.target.value.replace(/\D/g, '')); setError(''); }}/>
    <button disabled={!text} onClick={() => void add()}>{L('Adicionar', 'Add')}</button></div>
    {error && <p role="alert">{error} <HelpLink/></p>}
    <p className="privacy">{L('Para assinar e receber, use um computador.', 'To sign and receive, use a computer.')}</p>
  </section>;
}

export function Account({ locked, unlock, wallet, wallets, profile, setProfile, connect, open, create, checkIn, reload, disabled }: { locked: boolean; unlock: () => void; wallet: string; wallets: string[]; profile: Profile; setProfile: (p: Profile) => void; connect: () => void; open: Open; create: () => void; checkIn: (id: string) => void; reload: string; disabled: boolean }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [partial, setPartial] = useState(false);
  const [keeperDown, setKeeperDown] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [round, setRound] = useState(0);
  const [failed, setFailed] = useState(false);
  const [lookup, setLookup] = useState('');
  const a: Actions = { open, create, checkIn };
  useEffect(() => {
    if (!wallets.length) return;
    let live = true; setEntries(null); setPartial(false); setKeeperDown(false); setFailed(false);
    (async () => {
      // Without the keeper: probe the chain for the newest plans and read them directly (slower, newest only).
      const fromChain = async () => {
        const exists = (id: number) => loadPlan(String(id)).then(() => true, (e) => { if (/#202\b/.test(String(e))) return false; throw e; });
        const last = await findLastId(exists);
        const ids = Array.from({ length: Math.min(CHAIN_PLANS, last) }, (_, i) => last - i);
        return readDetails(ids, CHAIN_PLANS, async id => {
          const snap = await loadPlan(String(id));
          return toDetail(id, snap.plan, snap.status);
        });
      };
      try {
        const response = await fetch(`${KEEPER_API}/plans`);
        if (!response.ok) throw new Error('keeper');
        const rows: PlanRow[] = await response.json();
        if (!Array.isArray(rows)) throw new Error('keeper');
        const ids = [...new Set(wallets.flatMap(w => candidates(rows, w, rows.length)))];
        const { details, partial } = await readDetails(ids, MAX_DETAILS, async id => {
          const result = await fetch(`${KEEPER_API}/plans/${id}`);
          if (!result.ok) throw new Error('plan');
          const detail = await result.json();
          if (detail?.plan_id !== id || !detail.status || !detail.config) throw new Error('plan');
          return detail;
        });
        if (live) { setEntries(wallets.flatMap(w => entriesFor(details, w, Math.floor(Date.now() / 1000)))); setPartial(partial); setStamp(Date.now()); }
      } catch {
        try { const { details, partial } = await fromChain(); if (live) { setPartial(partial); setKeeperDown(true); setEntries(wallets.flatMap((w) => entriesFor(details, w, Math.floor(Date.now() / 1000)))); setStamp(Date.now()); } }
        catch { if (live) { setKeeperDown(true); setEntries(null); setFailed(true); } }
      }
    })();
    return () => { live = false; };
  }, [wallets.join(','), round, reload]);
  if (!wallets.length) return <section className="section"><p className="eyebrow">{L('Minha conta', 'My account')}</p><h2>{L('Conecte para ver seus planos.', 'Connect to see your plans.')}</h2><p>{L('Não há senha nem cadastro por e-mail: conecte a carteira e veja os planos em que ela tem um papel. Se você só tem uma frase de recuperação, importe-a na própria carteira, nunca aqui.', 'There is no password or e-mail sign-up: connect your wallet and see the plans where it has a role. If you only have a recovery phrase, import it in the wallet itself, never here.')}</p><button disabled={disabled} onClick={connect}>{L('Conectar carteira', 'Connect wallet')}</button></section>;
  const groups = groupEntries(entries ?? []);
  const urgent = groups.filter((g) => g.action), rest = groups.filter((g) => !g.action);
  // A degraded read that found nothing proves nothing: do not offer "create the first plan" on top of it.
  const unreliableEmpty = (keeperDown || partial) && !failed && entries !== null && !groups.length;
  return <>
    <section className="section dashboard">
      <div className="dash-head">
        <div><p className="eyebrow"><span className="identifier">{wallets.length > 1 ? L(`${wallets.length} carteiras`, `${wallets.length} wallets`) : short(wallets[0])}</span></p><h2>{L('Seus planos', 'Your plans')}</h2></div>
        {(entries === null || groups.length > 0 || unreliableEmpty) && <button className="secondary" disabled={disabled} onClick={create}>{L('Criar plano', 'Create plan')}</button>}
      </div>
      {(keeperDown || partial) && !failed && <div className="notice" role="status">
        <strong>{L('A consulta dos planos está incompleta.', 'The plan search is incomplete.')}</strong>
        <p>{keeperDown ? L(`A busca na rede cobre apenas os últimos ${CHAIN_PLANS} planos. Os avisos por e-mail podem atrasar.`, `The network search covers only the latest ${CHAIN_PLANS} plans. Email notices may be delayed.`) : L('Alguns planos ficaram fora desta consulta.', 'Some plans were omitted from this search.')} {L('Você também pode consultar um plano pelo número.', 'You can also look up a plan by number.')}</p>
        <button className="secondary" disabled={disabled} onClick={() => setRound(r => r + 1)}>{L('Tentar novamente', 'Try again')}</button> <HelpLink/>
      </div>}
      {failed && <p className="notice" role="alert">{L('Não foi possível carregar seus planos agora. Confira a internet e tente atualizar, ou abra um plano pelo número em “Consultar um plano”.', 'Your plans could not be loaded right now. Check your connection and try refreshing, or open a plan by number in “Look up a plan”.')} <button className="text-button" onClick={() => setRound((n) => n + 1)}>{L('Atualizar', 'Refresh')}</button> <HelpLink/></p>}
      {entries === null && !failed && <p role="status">{L('Consultando seus planos…', 'Loading your plans…')}</p>}
      {entries !== null && !unreliableEmpty && <>
        {!keeperDown && !partial && !urgent.length && rest.length > 0 && <p className="notice" role="status">{L('Nenhuma ação pendente como titular ou guardião.', 'No action pending as owner or guardian.')}</p>}
        {urgent.length > 0 && <div className="notice urgent"><strong>{L(`Precisa da sua ação (${urgent.length})`, `Needs your action (${urgent.length})`)}</strong><ul className="account-list">{urgent.map((g) => <PlanCard key={g.id} g={g} a={a} disabled={disabled} signer={wallet}/>)}</ul></div>}
        {urgent.length > 0 && rest.length > 0 && <h3>{L('Outros planos', 'Other plans')}</h3>}
        {rest.length ? <ul className="account-list">{rest.map((g) => <PlanCard key={g.id} g={g} a={a} disabled={disabled} signer={wallet}/>)}</ul>
          : !urgent.length && <div className="empty"><h3>{L('Nenhum plano por aqui ainda', 'No plans here yet')}</h3><p>{L('Nenhum plano em que esta carteira seja titular ou guardiã. Se você criou ou recebeu um plano com outra carteira, troque de carteira.', 'No plan where this wallet is the owner or a guardian. If you created or were given a plan with another wallet, switch wallets.')} <HelpLink/></p><button disabled={disabled} onClick={create}>{L('Criar o primeiro plano', 'Create your first plan')}</button></div>}
        <p className="privacy dashboard-updated">{L(`Atualizado às ${new Date(stamp).toLocaleTimeString(locale())}. `, `Updated at ${new Date(stamp).toLocaleTimeString(locale())}.`)} <button className="text-button" onClick={() => setRound((n) => n + 1)}>{L('Atualizar', 'Refresh')}</button></p>
      </>}
      <section className="tools" aria-labelledby="account-tools-title">
        <h3 id="account-tools-title">{L('Consultar ou comunicar', 'Look up or report')}</h3>
        <div className="tiles">
          <div className="tile"><h3>{L('Consultar um plano', 'Look up a plan')}</h3><p>{L('Titular e guardiões veem o estado e o histórico do plano pelo número.', 'Owners and guardians see a plan\'s state and history by its number.')}</p>
            <label htmlFor="dash-lookup">{L('Número do plano', 'Plan number')}</label>
            <div className="inline"><input id="dash-lookup" placeholder={L("Ex.: 12", "e.g. 12")} inputMode="numeric" value={lookup} onChange={(e) => setLookup(e.target.value.replace(/\D/g, ''))}/><button disabled={disabled || !lookup} onClick={() => open('publico', lookup)}>{L('Consultar', 'Look up')}</button></div></div>
          <ReportByNumber/>
        </div>
      </section>
    </section>
    {wallet && <HeirList wallet={wallet} open={open}/>}
    {locked ? <section className="section account-block"><h2>{L('Carteiras desta conta', 'Wallets in this account')}</h2><p>{L('A lista de carteiras vinculadas está protegida por passkey.', 'The linked wallet list is protected by a passkey.')}</p><button onClick={unlock}>{L('Desbloquear com passkey', 'Unlock with passkey')}</button></section> : <WalletsPanel wallet={wallet} profile={profile} setProfile={setProfile}/>}
  </>;
}
