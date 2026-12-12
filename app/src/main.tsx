import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Asset, Networks } from '@stellar/stellar-sdk';
import { assetIssue, guardiansIssue, periodsIssue, quorumIssue } from './config.ts';
import { amount, date, explain, hex, money, nextStep, paid, planId, short, stateName, sweepBlock, type Snapshot } from './domain';
import { type Review } from './review';
import { addTrustline, isSmartAccount, address, assetInfo, configScVal, connect, contracts, restoreSession, depositArgs, hashArg, invoke, isNullifierUsed, loadPlan, PendingTransaction, read, receipt, u64, validAccount, validateCreate, type CreateInput } from './chain';
import { checkClaim, claimArgs, parseProof, type HeirProof } from './claim.ts';
import { checkKitFits, readKit, type Kit } from './kit.ts';
import { proveInBrowser, type Stage } from './prove.ts';
import { sponsorAvailable, sponsoredClaim } from './sponsor.ts';
import { FinalTransactionError, readPending, type PendingRecord } from './transactions.ts';
import { AppError, detectLang, L, LANG_KEY, lang, locale, setLang, type Lang } from './i18n.ts';
import { NoticeContact, ReportDeath } from './notices.tsx';
import { Account } from './account.tsx';
import { phoneWalletEnabled } from './wallet.ts';
import { accountWallets, loadProfile, type Profile } from './profile.ts';
import { unlockWithPasskey } from './passkey.ts';
import { VaultManage, EditPlan, ClosePlan, OwnerLinks, type OwnerView } from './owner-screens.tsx';
import { assertOwnerAction, assertUnchangedPlan, ownerAmount, type OwnerAction } from './owner.ts';
import { HelpLink, SupportChannels } from './support';
import logo from '../../site/assets/colofon.svg';
import './style.css';
import '../../site/assets/footer.css';

const allViews = ['conta', 'publico', 'titular', 'criar', 'confirmar', 'designar', 'parte', 'receber', 'cofre', 'editar', 'encerrar', 'ajuda'] as const;
type View = typeof allViews[number];
const views = (): [View, string][] => [['conta', L('Minha conta', 'My account')], ['publico', L('Consultar um plano', 'Look up a plan')], ['titular', L('Sou titular', 'I am the owner')], ['confirmar', L('Sou guardião', 'I am a guardian')], ['parte', L('Sou herdeiro', 'I am an heir')], ['receber', L('Receber pelo espólio', 'Receive for the estate')]];
// The site is bilingual too: English lives under `en/`.
function GuideIcon({ kind = 'help' }: { kind?: 'help' | 'device' | 'clock' }) {
  return <svg className="guide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === 'help' && <><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 4.2 1.8c-1 .8-1.7 1.2-1.7 2.7m0 2.3v.2"/></>}
    {kind === 'device' && <><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v3m-4 0h8"/></>}
    {kind === 'clock' && <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>}
  </svg>;
}

function AppFooter() {
  return <footer className="colofon-footer">
    <div><a className="brand" href={siteUrl()}><img src={logo} alt=""/>Colofon</a><small>{L('Stellar · Rede de testes', 'Stellar · Testnet')}</small></div>
    <section className="footer-help">
      <h2>{L('Precisa de ajuda?', 'Need help?')}</h2>
      <HelpLink/>
    </section>
    <nav className="footer-links" aria-label={L('Rodapé', 'Footer')}>
      <a href="#tela=ajuda">{L('Dúvidas e termos', 'Help and terms')}</a>
      <a href="https://github.com/ThaisFReis/colofon" target="_blank" rel="noreferrer">{L('Código aberto', 'Open source')} ↗</a>
    </nav>
  </footer>;
}
function siteUrl() {
  const base = import.meta.env?.VITE_SITE_URL || '../index.html';
  return lang() === 'pt' ? base : base.replace(/\/?(index\.html)?$/, '/en/index.html');
}
const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
/** What the transaction will authorize, shown before the wallet prompt. A problem blocks the signature. */
function ReviewPanel({ review }: { review: Review | null }) {
  if (!review) return null;
  return <section className={'notice review-panel' + (review.ok ? '' : ' error')} aria-label={L('Revisão antes de assinar', 'Review before signing')}>
    <h3>{L('O que você vai autorizar', 'What you are about to authorize')}</h3>
    <ol>{review.calls.map((c, i) => <li key={i}><strong>{c.contractName}</strong> · <code>{c.fn}</code><ul>{c.lines.map(l => <li key={l}>{l}</li>)}</ul></li>)}</ol>
    {review.problems.map(p => <p key={p} role="alert">{p}</p>)}
  </section>;
}
function Tx({ hash }: { hash: string }) { return <a href={txUrl(hash)} target="_blank" rel="noreferrer">{L('Ver transação', 'View transaction')} {short(hash)} ↗</a>; }
const SUPPORT_URL = (import.meta.env?.VITE_SUPPORT_URL as string | undefined) || '';
const lastPlan = () => { try { return localStorage.getItem('colofon:last-plan') || ''; } catch { return ''; } };
const Why = ({ text }: { text: string }) => text ? <p className="why" role="note">{text}</p> : null;
function App() {
  useLocalizedValidation();
  const initial = new URLSearchParams(location.hash.slice(1));
  const [view, setView] = useState<View>(((allViews as readonly string[]).includes(initial.get('tela') || '') ? initial.get('tela') : 'conta') as View);
  const [id, setId] = useState(initial.get('plano') || '');
  const [data, setData] = useState<Snapshot | null>(null);
  const [wallet, setWallet] = useState('');
  const [profile, setProfile] = useState<Profile>(() => loadProfile(localStorage));
  const [unlocked, setUnlocked] = useState(false);
  // With a passkey, the linked list stays closed until the device verifies the user; a plain connected wallet still works.
  const locked = !!profile.credentialId && !unlocked;
  const accountList = accountWallets(locked ? { ...profile, wallets: [] } : profile, wallet);
  const entered = !!wallet || (!locked && profile.wallets.length > 0);
  const dashboardContent = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const content = dashboardContent.current;
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');
    if (!content?.animate || !motion.matches) return;

    const animation = content.animate(
      [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: 460, easing: 'ease-out' },
    );
    return () => animation.cancel();
  }, [view, entered]);

  async function unlockAccount() {
    try { await unlockWithPasskey(profile.credentialId!); setUnlocked(true); setError(''); }
    catch { setError(L('Não foi possível verificar a passkey. Tente de novo.', 'The passkey could not be verified. Try again.')); }
  }
  useEffect(() => { void restoreSession().then(a => { if (a) setWallet(w => w || a); }); }, []);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [language, setLanguage] = useState<Lang>(lang);
  const [details, setDetails] = useState('');
  const [lastTx, setLastTx] = useState('');
  const [journalError] = useState<unknown>(() => { try { readPending(localStorage); return null; } catch (e) { return e; } });
  const [pending, setPending] = useState<PendingRecord | null>(() => { try { return readPending(localStorage); } catch { return null; } });
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== 'colofon:pending') return;
      try { setPending(readPending(localStorage)); } catch (e) { report(e); }
    };
    addEventListener('storage', changed); return () => removeEventListener('storage', changed);
  }, []);
  const request = useRef(0);
  useEffect(() => {
    document.documentElement.lang = locale() === 'pt-BR' ? 'pt-BR' : 'en';
    document.title = L('Seu plano · Colofon', 'Your plan · Colofon');
  }, [language]);
  function switchLanguage(next: Lang) {
    setLang(next); setLanguage(next);
    // Messages already on screen were written in the previous language.
    setError(''); setMessage('');
    try { localStorage.setItem(LANG_KEY, next); } catch { /* The choice still applies to this visit. */ }
    const url = new URL(location.href); url.searchParams.set('lang', next); history.replaceState(null, '', url);
  }
  const lock = useRef(false);
  function report(e: unknown) { setError(explain(e)); setDetails(String(e)); }
  function navigate(next: View, plan = data?.id || id || (['titular', 'confirmar', 'parte', 'receber', 'publico'].includes(next) ? lastPlan() : '')) {
    setMenuOpen(false);
    setView(next);
    const hash = '#' + new URLSearchParams({ tela: next, ...(plan ? { plano: plan } : {}) });
    if (location.hash === hash) window.scrollTo({ top: 0, behavior: 'instant' });
    else location.hash = hash;
    setError('');
    setMessage('');
  }
  useEffect(() => {
    const listener = () => {
      const q = new URLSearchParams(location.hash.slice(1));
      const next = q.get('tela');
      if (!next || !(allViews as readonly string[]).includes(next)) return;
      setMenuOpen(false);
      setView(next as View);
      window.scrollTo({ top: 0, behavior: 'instant' });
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
    try { planId(plan); const result = await loadPlan(plan); if (current === request.current) { setData(result); try { localStorage.setItem('colofon:last-plan', plan); } catch { /* optional */ } } }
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
    if (!wallet) throw new AppError(L('Conecte sua carteira para assinar.', 'Connect your wallet to sign.'));
    const result = await invoke(wallet, contract, method, args, setMessage, { asset: data ? { contractId: data.plan.config.asset, symbol: data.asset.symbol, decimals: data.asset.decimals } : undefined, onReview: setReview });
    setLastTx(result.hash); return result;
  }
  async function planAction(method: string, args: Parameters<typeof invoke>[3], contract = contracts.trigger.contractId) {
    await run(async () => {
      const original = data;
      if (!original) throw new AppError(L('Consulte o plano antes de continuar.', 'Look up the plan before continuing.'));
      if (['deposit', 'withdraw', 'update_plan', 'revoke'].includes(method)) {
        const fresh = await loadPlan(original.id);
        assertOwnerAction(fresh, wallet, method as OwnerAction);
        if (method === 'update_plan') assertUnchangedPlan(original, fresh);
      }
      await call(contract, method, args);
      setMessage(L('Transação confirmada na rede.', 'Transaction confirmed on the network.'));
      if (method === 'update_plan') navigate('titular', original.id);
      await refresh(original.id);
    });
  }
  async function recover() {
    if (!pending || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await receipt(pending);
      if (pending.method === 'create_plan') {
        const newId = String(result.value); planId(newId);
        localStorage.setItem('colofon:created-plan', newId); setId(newId); navigate('titular', newId); await refresh(newId);
      } else if (pending.planId || id) { const plan = pending.planId || id; setId(plan); const recoveredView: View = ({ check_in: 'titular', deposit: 'cofre', withdraw: 'cofre', update_plan: 'titular', revoke: 'encerrar', confirm_death: 'confirmar', propose_estate: 'designar', approve_estate: 'designar', contest_estate: 'designar', claim_estate: 'receber', claim_zk: 'parte', sweep: 'receber' } as Record<string, View>)[pending.method] || 'publico'; navigate(recoveredView, plan); await refresh(plan); }
      setLastTx(result.hash); setMessage(L('Transação confirmada. Confira o saldo antes de continuar.', 'Transaction confirmed. Check the balance before continuing.'));
      localStorage.removeItem('colofon:pending'); setPending(null);
    } catch (e) {
      report(e);
      // Only a definitive ledger failure permits a new submission.
      if (e instanceof FinalTransactionError) { localStorage.removeItem('colofon:pending'); setPending(null); }
    } finally { lock.current = false; setBusy(false); }
  }
  const disabled = busy || loading || !!pending || !!journalError;
  const langSwitch = <span className="lang" role="group" aria-label={L('Idioma', 'Language')}>{(['pt', 'en'] as const).map(code => <button key={code} type="button" lang={code === 'pt' ? 'pt-BR' : 'en'} aria-pressed={lang() === code} disabled={busy} onClick={() => switchLanguage(code)}>{code.toUpperCase()}</button>)}</span>;
  const signIn = () => void run(async () => { const connected = await connect(); setWallet(connected); if (view === 'publico' && !id) navigate('conta'); setMessage(L('Carteira conectada na rede de testes.', 'Wallet connected on testnet.')); });
  // Entry screen: only the sign-in, no tabs, no headings of the other screens.
  if (view === 'conta' && !entered) return <>
    <a className="skip" href="#conteudo">{L('Pular para o conteúdo', 'Skip to content')}</a>
    <div className="network" role="note"><strong>{L('Rede de testes.', 'Testnet.')}</strong> <span>{L('Use apenas ativos de teste, sem valor.', 'Use test assets only, with no value.')}</span></div>
    <header className="mast login-mast"><a className="brand" href={siteUrl()}><img src={logo} alt=""/>Colofon</a><a className="login-back" href={siteUrl()}>{L('← Voltar ao início', '← Back to home')}</a>{langSwitch}</header>
    <main id="conteudo" className="login">
      <section className="login-story" aria-labelledby="welcome-title">
        <h1 id="welcome-title">{L('O cuidado continua.', 'Care continues.')}</h1>
        <div className="login-engraving" aria-hidden="true"><img src="/assets/gravura.svg" alt=""/></div>
      </section>
      <section className="login-card" aria-labelledby="login-title">
        <h2 id="login-title">{L('Acesse sua conta.', 'Access your account.')}</h2>
        <p className="login-description">{L('Conecte sua carteira para acessar seus planos e os convites em que você tem um papel.', 'Connect your wallet to access your plans and the invitations where you have a role.')}</p>
        {profile.credentialId && <button className="login-button" disabled={disabled} onClick={() => void unlockAccount()}><span>{L('Entrar com passkey', 'Sign in with passkey')}</span><span aria-hidden="true">↗</span></button>}
        <button className={profile.credentialId ? 'secondary login-alt' : 'login-button'} disabled={disabled} aria-busy={busy} onClick={signIn}><span>{busy ? L('Conectando…', 'Connecting…') : L('Conectar carteira', 'Connect wallet')}</span><span aria-hidden="true">↗</span></button>
        {error && <p role="alert" className="login-error">{error} <HelpLink/></p>}
        <p className="login-wallets">Varial · xBull · Albedo · LOBSTR · Hana</p>
        <div className="login-assurance"><p><strong>{L('Sua carteira é a sua conta.', 'Your wallet is your account.')}</strong>{L('Sem senha ou cadastro por e-mail. Suas chaves e sua frase de recuperação ficam na sua carteira.', 'No password or e-mail sign-up. Your keys and recovery phrase stay in your wallet.')}</p></div>
        <details className="login-help"><summary>{L('Ainda não tenho uma carteira', 'I do not have a wallet yet')}</summary><p>{L('Instale uma carteira Stellar para começar. Se já tem uma frase de recuperação, importe-a na própria carteira, nunca aqui.', 'Install a Stellar wallet to get started. If you already have a recovery phrase, import it in the wallet itself, never here.')} <a href="https://varialwallet.com" target="_blank" rel="noreferrer">{L('Conhecer a Varial ↗ (abre em outra aba)', 'Discover Varial ↗ (opens in a new tab)')}</a></p></details>
        <div className="login-public"><button className="text-button" disabled={disabled} onClick={() => navigate('publico')}>{L('Abrir um plano pelo número →', 'Open a plan by its number →')}</button></div>
      </section>
    </main>
    <AppFooter/>
  </>;
  const screenHelp = <>
      {view !== 'criar' && <div className="screen-guide"><DashboardGuide key={view} view={view}/></div>}
      {view !== 'publico' && view !== 'conta' && view !== 'ajuda' && !wallet && <aside className="notice"><details><summary><strong>{L('Antes de assinar', 'Before you sign')}</strong></summary><p>{L('Para agir neste app você precisa de uma carteira Stellar (Varial, xBull, Albedo, LOBSTR, Hana e outras). Ela guarda as suas chaves e a sua frase de recuperação; o app nunca pede nem vê nenhuma das duas.', 'To act in this app you need a Stellar wallet (Varial, xBull, Albedo, LOBSTR, Hana and others). It keeps your keys and recovery phrase; the app never asks for or sees either.')} <a href="https://varialwallet.com" target="_blank" rel="noreferrer">{L('Instalar a Varial ↗ (abre em outra aba)', 'Install Varial ↗ (opens in a new tab)')}</a></p><p>{L('Se você já tem uma frase de recuperação, importe-a na própria carteira, nunca aqui. Escolha a rede de testes (Testnet) e clique em “Conectar carteira”. Assine em um computador.', 'If you already have a recovery phrase, import it in the wallet itself, never here. Pick the test network (Testnet) and click “Connect wallet”. Sign on a computer.')}</p></details></aside>}
      {['titular', 'confirmar', 'designar', 'parte', 'receber', 'cofre', 'editar', 'encerrar', 'criar'].includes(view) && <details key={view} className="guide-card computer-note"><summary><GuideIcon kind="device"/>{L('Como assinar pelo computador', 'How to sign on a computer')}</summary><p>{phoneWalletEnabled ? L('Para assinar, use um computador: ao conectar, escolha WalletConnect e leia o QR code com a carteira do seu celular. No celular você pode consultar.', 'To sign, use a computer: when connecting, choose WalletConnect and scan the QR code with the wallet on your phone. On a phone you can look things up.') : L('Para assinar, use um computador com a carteira instalada. No celular você pode apenas consultar.', 'To sign, use a computer with the wallet installed. On a phone you can only look things up.')}</p></details>}
  </>;
  return <>
    <a className="skip" href="#conteudo">{L('Pular para o conteúdo', 'Skip to content')}</a>
    <header className="mast"><a className="brand" href={siteUrl()}><img src={logo} alt=""/>Colofon</a><span className="edition">{L('Seu plano, em ordem.', 'Your plan, in order.')}</span>{langSwitch}<button className="wallet secondary" disabled={disabled} onClick={() => void run(async () => { const connected = await connect(); setWallet(connected); if (view === 'publico' && !id) navigate('conta'); setMessage(L('Carteira conectada na rede de testes.', 'Wallet connected on testnet.')); })}>{wallet ? short(wallet) + L(' · Trocar', ' · Switch') : L('Conectar carteira', 'Connect wallet')}</button></header>
    <div className="network">{L('Stellar · Rede de testes', 'Stellar · Testnet')} <span>{L('Use apenas ativos de teste.', 'Use test assets only.')}</span></div>
    <div className="app-layout">
    <button type="button" className="menu-toggle" aria-expanded={menuOpen} aria-controls="app-menu" onClick={() => setMenuOpen(o => !o)}>{menuOpen ? L('Fechar o menu', 'Close the menu') : L('Menu: criar, consultar, meu papel', 'Menu: create, look up, my role')}</button>
    <aside id="app-menu" className={menuOpen ? 'app-sidebar open' : 'app-sidebar'}>
      <p className="eyebrow sidebar-label">{L('Seu espaço', 'Your space')}</p>
      <nav aria-label={L('Caminhos do aplicativo', 'App navigation')}>
        <p className="nav-group">{L('Visão geral', 'Overview')}</p>
        {views().slice(0, 2).map(([key, label]) => <button key={key} aria-current={view === key ? 'page' : undefined} disabled={disabled} onClick={() => navigate(key)}>{label}<span aria-hidden="true">→</span></button>)}
        <button className="sidebar-create" aria-current={view === 'criar' ? 'page' : undefined} disabled={disabled} onClick={() => navigate('criar')}>{L('Criar plano', 'Create plan')}<span aria-hidden="true">+</span></button>
        <p className="nav-group">{L('Meu papel no plano', 'My role in the plan')}</p>
        {views().slice(2).map(([key, label]) => <button key={key} aria-current={view === key || (key === 'confirmar' && view === 'designar') || (key === 'titular' && ['cofre', 'editar', 'encerrar'].includes(view)) ? 'page' : undefined} disabled={disabled} onClick={() => navigate(key)}>{label}<span aria-hidden="true">→</span></button>)}
        <p className="nav-group">{L('Precisa de ajuda?', 'Need help?')}</p>
        <button aria-current={view === 'ajuda' ? 'page' : undefined} disabled={disabled} onClick={() => navigate('ajuda')}>{L('Dúvidas e termos', 'Help and terms')}<span aria-hidden="true">?</span></button>
      </nav>
      <a className="sidebar-home" href={siteUrl()}>{L('← Sobre o Colofon', '← About Colofon')}</a>
    </aside>
    <main ref={dashboardContent} id="conteudo" className="app-content">
      <div className={view === 'conta' ? 'page-heading account-heading' : 'page-heading'}><h1>{({ ajuda: L('Dúvidas e termos', 'Help and terms'), conta: L('Minha conta', 'My account'), publico: L('Consultar um plano', 'Look up a plan'), titular: L('Painel do titular', 'Owner dashboard'), criar: L('Criar plano', 'Create a plan'), confirmar: L('Painel do guardião', 'Guardian dashboard'), designar: L('Designar conta do espólio', 'Designate the estate account'), parte: L('Receber minha parte', 'Claim my share'), receber: L('Receber pelo espólio', 'Receive for the estate'), cofre: L('Gerenciar cofre', 'Manage vault'), editar: L('Editar plano', 'Edit plan'), encerrar: L('Encerrar plano', 'Close plan') })[view]}</h1><p className="intro">{({ ajuda: L('Entenda os termos do seu plano. Abra apenas o assunto que precisa consultar.', 'Understand the terms of your plan. Open only the topic you need.'), conta: L('Os planos em que esta carteira tem um papel.', 'The plans where this wallet has a role.'), publico: L('O titular e os guardiões consultam o estado e os registros do plano. Conecte a carteira.', 'The owner and the guardians see the plan\'s state and records. Connect the wallet.'), titular: L('Um sinal seu renova o prazo. Confira o cofre e mantenha seu plano em dia.', 'A sign from you renews the deadline. Check the vault and keep your plan up to date.'), criar: L('Escolha o destino, as pessoas de confiança e os prazos do seu plano.', 'Choose your plan\'s destination, trusted people and periods.'), confirmar: L('Confira os prazos e as informações antes de confirmar o falecimento.', 'Check the deadlines and information before confirming the death.'), designar: L('Os guardiões conferem o documento e aprovam a mesma conta do espólio.', 'The guardians check the document and approve the same estate account.'), parte: L('Sua prova mostra que a parte é sua, sem revelar quem são os outros herdeiros.', 'Your proof shows the share is yours, without revealing who the other heirs are.'), receber: L('Acompanhe a designação e confira quando os ativos podem ser recebidos.', 'Follow the designation and see when the assets can be received.'), cofre: L('Adicione ao cofre ou retire para a conta do titular, conforme o estado do plano.', 'Add to the vault or withdraw to the owner’s account, as the plan state allows.'), editar: L('Confira destino, guardiões e prazos antes de assinar as mudanças.', 'Check the destination, guardians and periods before signing changes.'), encerrar: L('Confira as consequências. O encerramento é definitivo e não retira o saldo automaticamente.', 'Check the consequences. Closure is permanent and does not withdraw the balance automatically.') })[view]}</p></div>
      {view !== 'parte' && screenHelp}
      {view !== 'criar' && view !== 'conta' && view !== 'ajuda' && <form className="lookup" onSubmit={e => { e.preventDefault(); location.hash = new URLSearchParams({ tela: view, plano: id }).toString(); void refresh(); }}><label htmlFor="plan-id">{L('Número do plano', 'Plan number')}</label><p className="privacy">{L('Não sabe o número? Ele está na carta, no testamento ou na mensagem de quem criou o plano.', 'Do not know the number? It is in the letter, the will or the message from whoever created the plan.')}</p><div><input id="plan-id" placeholder={L("Ex.: 12", "e.g. 12")} inputMode="numeric" pattern="[1-9][0-9]*" required value={id} disabled={disabled} onChange={e => { setId(e.target.value); setData(null); setError(''); ++request.current; }}/><button disabled={disabled}>{loading ? L('Consultando…', 'Looking up…') : L('Consultar um plano', 'Look up a plan')}</button></div></form>}
      <ReviewPanel review={review}/><div aria-live="polite" aria-atomic="true">{message && <p className="notice">{message}</p>}{lastTx && <p className="transaction"><Tx hash={lastTx}/></p>}{error && <div className="notice error" role="alert"><p>{error} <HelpLink/></p><details><summary>{L('Detalhes técnicos', 'Technical details')}</summary><pre>{details}</pre></details></div>}</div>
      {!!journalError && <p className="notice error" role="alert">{explain(journalError)}</p>}
      {pending && <aside className="notice"><h2>{L('Há uma transação aguardando confirmação.', 'A transaction is awaiting confirmation.')}</h2><p>{L('Confira o resultado antes de enviar outra operação, inclusive após recarregar a página.', 'Check the result before sending another operation, even after reloading the page.')}</p><Tx hash={pending.hash}/><button className="secondary" disabled={busy} onClick={() => void recover()}>{L('Consultar confirmação', 'Check confirmation')}</button></aside>}
      {view === 'ajuda' ? null : view === 'conta' ? <Account locked={locked} unlock={() => void unlockAccount()} wallet={wallet} wallets={accountList} profile={profile} setProfile={setProfile} disabled={disabled} reload={lastTx} connect={() => void run(async () => { setWallet(await connect()); })} open={(v, n) => { navigate(v, n); void refresh(n); }} create={() => navigate('criar')} checkIn={n => void run(async () => { await call(contracts.trigger.contractId, 'check_in', [u64(n)]); setMessage(L(`Sinal de vida registrado no plano nº ${n}.`, `Sign of life recorded on plan no. ${n}.`)); })}/>
      : view === 'criar' ? <Create key={wallet} wallet={wallet} disabled={disabled} run={run} call={call} progress={setMessage} complete={async newId => { setId(newId); navigate('titular', newId); await refresh(newId); }}/>
      : loading ? <p className="empty" role="status">{L('Consultando os contratos na Stellar…', 'Reading the contracts on Stellar…')}</p>
      : data && !mayOpen(data, wallet, view) ? <Restricted view={view}/>
      : data ? <>{view !== 'parte' && <PlanSummary data={data}/>}{view === 'publico' ? <><p className="privacy">{L('O saldo deste cofre é público. Qualquer pessoa pode consultá-lo na rede Stellar.', 'This vault balance is public. Anyone can look it up on the Stellar network.')}</p><History id={data.id}/></>
        : view === 'titular' ? <Owner key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction} navigate={navigate}/>
        : view === 'cofre' ? <VaultManage key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction}/>
        : view === 'editar' ? <EditPlan key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction}/>
        : view === 'encerrar' ? <ClosePlan key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction} withdraw={() => navigate('cofre')}/>
        : view === 'confirmar' ? <><RoleGuide role="guardian" data={data}/><Guardian key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction} designate={() => navigate('designar')}/></>
        : view === 'designar' ? <Estate key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction}/>
        : view === 'parte' ? <>{(data.status.state === 0 || data.status.state === 1) && !paid(data) && <ReportDeath planId={data.id}/>}<Heir key={data.id + wallet} data={data} wallet={wallet} disabled={disabled} action={planAction} run={run} progress={setMessage} sponsored={async hash => { setLastTx(hash); setMessage(L('Sua parte foi enviada e a transação foi confirmada na rede.', 'Your share was sent and the transaction was confirmed on the network.')); await refresh(data.id); }}/></>
        : <><Receive key={data.id} data={data} disabled={disabled || !wallet} action={planAction}/><ExecutorGuide data={data}/></>}
        {view === 'titular' && wallet && wallet === data.plan.owner && <NoticeContact planId={data.id} wallet={wallet} role="owner"/>}
        {view === 'confirmar' && wallet && data.plan.config.guardians.includes(wallet) && <NoticeContact planId={data.id} wallet={wallet} role="guardian"/>}
        {['cofre', 'editar', 'encerrar'].includes(view) && <button className="text-button back-owner" disabled={disabled} onClick={() => navigate('titular')}>{L('Voltar ao painel do titular', 'Back to the owner dashboard')}</button>}
        {view !== 'publico' && <button className="text-button" disabled={disabled} onClick={() => navigate('publico')}>{L('Ver o plano (titular e guardiões) ↗', 'View the plan (owner and guardians) ↗')}</button>}
        <p className="privacy">{L('Verifique na rede:', 'Verify on the network:')} <a href={`https://stellar.expert/explorer/testnet/contract/${contracts.registry.contractId}`} target="_blank" rel="noreferrer">{L('contrato do registro ↗', 'registry contract ↗')}</a> · <a href={`https://stellar.expert/explorer/testnet/contract/${contracts.vault.contractId}`} target="_blank" rel="noreferrer">{L('contrato do cofre ↗', 'vault contract ↗')}</a></p><p className="updated">{L('Consulta de', 'Read on')} {new Date(data.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' })}. <button className="text-button" disabled={disabled} onClick={() => void refresh()}>{L('Atualizar dados', 'Refresh data')}</button></p>
      </> : <div className="empty"><p>{L('Informe o número do plano para acompanhar seus registros.', 'Enter the plan number to follow its records.')}</p>{view === 'titular' && <button className="secondary" disabled={disabled} onClick={() => navigate('criar')}>{L('Ainda não tenho plano', 'I don\'t have a plan yet')}</button>}</div>}
      {view === 'parte' && <details className="guide-card"><summary>{L('Ajuda', 'Help')}</summary>
        {screenHelp}
        {data && <RoleGuide role="heir" data={data}/>}
      </details>}
      {view === 'ajuda' && <section className="section"><h2>{L('Atendimento', 'Support')}</h2><SupportChannels/></section>}
      {view === 'ajuda' && <section className="help-topics" aria-label={L('Termos do plano', 'Plan terms')}>{([
        [L('Sinal de vida (check-in)', 'Check-in'), L('Um clique assinado em que o titular avisa que continua por aqui.', 'A signed click by which the owner says they are still around.')],
        [L('Prazo de espera (carência)', 'Grace period'), L('Tempo de espera depois que o sinal de vida vence, antes de qualquer entrega.', 'A waiting time after the check-in lapses, before anything is delivered.')],
        [L('Guardião', 'Guardian'), L('Pessoa de confiança que confirma o falecimento. Não consegue mexer no dinheiro.', 'A trusted person who confirms the death. They cannot move the money.')],
        [L('Quórum (confirmações necessárias)', 'Quorum (confirmations required)'), L('Quantos guardiões precisam confirmar o falecimento. Recomendamos a maioria: 2 de 3.', 'How many guardians must confirm the death. We recommend a majority: 2 of 3.')],
        [L('Inventariante', 'Executor'), L('Pessoa nomeada na Justiça ou no cartório para administrar o inventário. É ela quem controla a conta do espólio e a quem os guardiões indicam como destino.', 'The person appointed in court or by a notary to administer probate. They control the estate account the guardians designate as the destination.')],
        [L('Espólio', 'Estate'), L('O conjunto dos bens de quem faleceu, administrado no inventário.', 'Everything a person leaves behind, handled in probate.')],
        [L('Trust (conta fixa)', 'Trust (fixed account)'), L('Estrutura jurídica de outros países que guarda bens em favor de outras pessoas; não tem equivalente direto no Brasil. Aqui, é uma conta fixa que recebe tudo sem passar pelo espólio. Use só se um advogado indicar.', 'A legal arrangement from other countries that holds assets for other people; it has no direct equivalent in Brazil. Here it is a fixed account that receives everything without going through the estate. Use it only if a lawyer advises it.')],
        [L('Trustline (autorização para receber)', 'Trustline (permission to receive)'), L('Autorização que uma conta Stellar dá para receber um ativo.', 'The permission a Stellar account gives to receive an asset.')],
        [L('Kit e prova', 'Kit and proof'), L('O kit é o segredo do herdeiro. A prova demonstra o direito à parte sem revelar o segredo.', 'The kit is the heir’s secret. The proof shows the right to the share without revealing the secret.')],
        [L('Ativo (XLM ou TUSDC)', 'Asset (XLM or TUSDC)'), L('A moeda que fica guardada no plano. Na rede de testes, XLM de teste (padrão) ou TUSDC, um dólar digital de teste. Nenhum tem valor real.', 'The currency kept in the plan. On testnet, test XLM (default) or TUSDC, a test digital dollar. Neither has real value.')],
        [L('Emissor (quem criou o ativo)', 'Issuer (who created the asset)'), L('Quem criou o ativo. Qualquer pessoa pode criar um ativo com o mesmo nome, por isso confira o emissor.', 'Whoever created the asset. Anyone can create an asset with the same name, so check the issuer.')],
        [L('Contestação do espólio', 'Estate challenge'), L('Prazo em que a conta de destino escolhida pelos guardiões pode ser contestada antes de receber o valor.', 'The period in which the destination account chosen by the guardians can be challenged before it receives the funds.')],
        [L('Como começar, em 3 passos', 'How to start, in 3 steps'), L('1) Instale uma carteira Stellar (por exemplo a Varial) e guarde a frase de recuperação fora do computador. 2) Mude a carteira para a rede de testes (Testnet) e peça XLM de teste pelo Friendbot. 3) Volte aqui e escolha “Conectar carteira”. Em plano real, ainda não: só rede de testes.', '1) Install a Stellar wallet (for example Varial) and keep the recovery phrase offline. 2) Switch the wallet to the test network (Testnet) and get test XLM from Friendbot. 3) Come back here and choose “Connect wallet”. For a real plan, not yet: test network only.')],
        [L('E se eu perder a carteira?', 'What if I lose my wallet?'), L('Sem a frase de recuperação, ninguém recupera a carteira, nem a equipe. Um titular que perde o acesso não consegue mais dar o sinal de vida; guardiões e herdeiros seguem as regras do plano. Guarde cópias da frase em lugares separados.', 'Without the recovery phrase, nobody can recover the wallet, not even the team. An owner who loses access can no longer check in; guardians and heirs follow the plan’s rules. Keep copies of the phrase in separate places.')],
        [L('O que a prova de herdeiro prova', 'What the heir proof proves'), L('Prova, sem revelar o testamento, que você é um dos herdeiros do plano, com esta parte e esta conta de destino. Não revela quem são os outros. Quem a verifica é o contrato, na rede.', 'It proves, without revealing the will, that you are one of the plan’s heirs, with this share and this destination account. It does not reveal who the others are. The contract verifies it on the network.')],
        [L('Quanto custa assinar', 'What signing costs'), L('Na rede de testes, criar um plano custa cerca de 0,5 XLM de teste e as demais ações, frações disso; a carteira mostra a taxa antes de cada assinatura. Não estimamos o custo na rede real, porque ele depende do preço do XLM.', 'On testnet, creating a plan costs about 0.5 test XLM and the other actions fractions of that; your wallet shows the fee before each signature. We do not estimate the cost on the real network, because it depends on the price of XLM.')],
        [L('Termos de uso (protótipo)', 'Terms of use (prototype)'), L('O Colofon é um protótipo de código aberto na rede de testes, sem auditoria, e usa ativos de teste sem valor. Não use dinheiro real. Nada aqui é aconselhamento jurídico, fiscal ou financeiro, e a confirmação dos guardiões não substitui a certidão de óbito nem o inventário. O software é oferecido como está, sem garantia.', 'Colofon is an open-source prototype on the test network, unaudited, using test assets with no value. Do not use real money. Nothing here is legal, tax or financial advice, and the guardians’ confirmation does not replace the death certificate or probate. The software is provided as is, without warranty.')],
        [L('Privacidade', 'Privacy'), L('O app não tem cadastro nem senha e nunca vê suas chaves. A lista de carteiras vinculadas, os planos de herdeiro e o último plano consultado ficam só neste navegador. Dados na blockchain são públicos e permanentes. Se você informar um e-mail para avisos, ele fica no serviço de avisos (keeper) e é usado só para esses avisos.', 'The app has no sign-up or password and never sees your keys. The list of linked wallets, heir plans and the last plan looked up stay in this browser only. Data on the blockchain is public and permanent. If you give an e-mail for notices, it is kept by the notice service (keeper) and used only for those notices.')],
        [L('Verificar os contratos', 'Verify the contracts'), L('Os quatro contratos são públicos e o código está no GitHub. Endereços: registro, gatilho, cofre e verificador, abaixo. Na rede de testes, a chave que pode atualizar os contratos é uma só, do desenvolvedor; antes de dinheiro real seriam necessários multisig com atraso, auditoria e uma cerimônia multiparte para as provas.', 'The four contracts are public and the code is on GitHub. Addresses: registry, trigger, vault and verifier, below. On testnet, the key that can upgrade the contracts is a single developer key; before real money, a multisig with a delay, an audit and a multi-party ceremony for the proofs would be needed.')],
        [L('Para dinheiro real', 'Toward real money'), L('Ainda não há data. O caminho: auditoria dos contratos, cerimônia multiparte, administração por multisig com atraso, parecer jurídico e uma rota de conversão para a moeda local por um provedor regulado.', 'There is no date yet. The path: a contract audit, a multi-party ceremony, multisig administration with a delay, a legal opinion and a route to convert to local currency through a regulated provider.')],
        [L('Contato e suporte', 'Contact and support'), L('Não há atendimento humano garantido. Dúvidas e problemas vão para as issues do projeto no GitHub; nunca envie chaves, frases de recuperação ou kits.' + (SUPPORT_URL ? ' Contato: ' + SUPPORT_URL : ''), 'There is no guaranteed human support. Questions and problems go to the project’s GitHub issues; never send keys, recovery phrases or kits.' + (SUPPORT_URL ? ' Contact: ' + SUPPORT_URL : ''))],
        [L('Assinar', 'Sign'), L('Aprovar uma ação na sua carteira. Ela mostra a taxa antes e você pode recusar. Peça sempre no computador.', 'Approving an action in your wallet. It shows the fee first and you can decline. Do it on a computer.')],
      ]).map(([term, meaning]) => <details className="help-topic" key={term}><summary>{term}<span aria-hidden="true">+</span></summary><p>{meaning}</p></details>)}</section>}
      {view === 'ajuda' && <section className="help-topics" aria-label={L('Endereços dos contratos', 'Contract addresses')}><h2>{L('Endereços dos contratos (rede de testes)', 'Contract addresses (testnet)')}</h2><ul>{(['registry', 'trigger', 'vault', 'verifier'] as const).map(k => <li key={k}><strong>{k}</strong> <a className="identifier" href={`https://stellar.expert/explorer/testnet/contract/${contracts[k].contractId}`} target="_blank" rel="noreferrer">{contracts[k].contractId} ↗</a></li>)}</ul></section>}
    </main></div><AppFooter/>
  </>;
}
/** The app opens a plan's state and balance only for its owner and guardians (and the estate account on the receive screen). The heir screen is opened with the heir's own kit and shows no plan summary.
 *  This limits what the screen shows; the contracts themselves stay readable on the network, as the privacy note says. */
export function mayOpen(s: Snapshot, wallet: string, view: View): boolean {
  if (view === 'parte') return true;
  if (!wallet) return false;
  const role = wallet === s.plan.owner || s.plan.config.guardians.includes(wallet);
  return view === 'receber' ? role || wallet === s.estate?.[0] || wallet === s.proposal?.account : role;
}
function Restricted({ view }: { view: View }) {
  return <section className="section restricted" role="status"><p className="eyebrow">{L('Acesso restrito', 'Restricted')}</p><h2>{L('Este plano só abre para o titular e os guardiões.', 'This plan opens only for its owner and guardians.')}</h2><p>{view === 'receber' ? L('Conecte a carteira do titular, de um guardião ou da conta do espólio.', 'Connect the wallet of the owner, a guardian or the estate account.') : L('Conecte a carteira do titular ou de um guardião do plano.', 'Connect the wallet of the plan\'s owner or one of its guardians.')}</p><p className="privacy">{L('Esta é uma restrição da tela. Os contratos continuam legíveis por qualquer pessoa na rede Stellar; o que eles não guardam é quem são os herdeiros.', 'This is a restriction of the screen. The contracts stay readable by anyone on the Stellar network; what they do not hold is who the heirs are.')}</p></section>;
}
function PlanSummary({ data: s }: { data: Snapshot }) {
  const { plan: { config: c }, status: t, vault: v } = s;
  const label = paid(s) ? L('Pago', 'Paid') : stateName(t.state);
  return <section className="summary-panel" aria-label={L('Resumo do plano', 'Plan summary')}><div className="summary-top"><p className="eyebrow">{L('Plano nº', 'Plan no.')} {s.id}</p><span className={'status state-' + t.state}>{label}</span></div><ol className="steps" aria-label={L('Etapas do plano', 'Plan stages')}>{(t.state === 3 ? [stateName(3)] : [stateName(0), stateName(1), stateName(2), L('Pago', 'Paid')]).map((step, n) => <li key={step} aria-current={step === label ? 'step' : undefined}><span>{t.state === 3 ? '—' : n + 1}</span>{step}</li>)}</ol><dl className="facts"><div><dt>{L('Destino', 'Destination')}</dt><dd>{c.destination[0] === 'Designated' ? L('Conta do espólio', 'Estate account') : c.destination[0] === 'Trust' ? L('Trust · conta fixa', 'Trust · fixed account') : L('Partes privadas dos herdeiros', 'Private heir shares')}</dd></div><div><dt>{v.released ? L('Saldo a receber', 'Balance to receive') : L('Saldo do cofre', 'Vault balance')}</dt><dd>{money(v.balance, s.asset.decimals)} <small>{s.asset.symbol}</small></dd></div><div><dt>{L('Guardiões', 'Guardians')}</dt><dd>{c.guardians.length} <small>· {L('quórum de', 'quorum of')} {c.threshold}</small></dd></div><div><dt>{L('Confirmações de óbito', 'Death confirmations')}</dt><dd>{t.confirmations.filter(g => c.guardians.includes(g)).length} <small>{L('de', 'of')} {c.threshold}</small></dd></div></dl><div className="next"><p className="eyebrow">{L('Próximo passo', 'Next step')}</p><p>{nextStep(s)}</p></div><p className="privacy">{L('A lista de herdeiros, as partes e os segredos não aparecem nesta página.', 'The heir list, the shares and the secrets do not appear on this page.')}</p></section>;
}
type Action = (method: string, args: Parameters<typeof invoke>[3], contract?: string) => Promise<void>;
type ScreenProps = { data: Snapshot; wallet: string; disabled: boolean; action: Action };

/** Native form bubbles follow the browser language; show them in the app language instead. */
function useLocalizedValidation() {
  useEffect(() => {
    const onInvalid = (e: Event) => {
      const el = e.target as HTMLInputElement; if (!el.setCustomValidity) return;
      el.setCustomValidity('');
      const v = el.validity;
      el.setCustomValidity(v.valueMissing ? L('Preencha este campo.', 'Please fill in this field.')
        : v.patternMismatch || v.badInput || v.typeMismatch ? L('Use o formato pedido (por exemplo, só números inteiros).', 'Use the requested format (for example, whole numbers only).')
        : v.rangeUnderflow ? L('O valor é menor que o permitido.', 'The value is too small.')
        : v.rangeOverflow ? L('O valor é maior que o permitido.', 'The value is too large.')
        : L('Valor inválido.', 'Invalid value.'));
    };
    const onInput = (e: Event) => (e.target as HTMLInputElement).setCustomValidity?.('');
    document.addEventListener('invalid', onInvalid, true); document.addEventListener('input', onInput, true);
    return () => { document.removeEventListener('invalid', onInvalid, true); document.removeEventListener('input', onInput, true); };
  }, []);
}
function Owner({ data: s, wallet, disabled, action, navigate }: ScreenProps & { navigate?: (next: OwnerView) => void }) {
  const [value, setValue] = useState('');
  const [validation, setValidation] = useState('');
  useEffect(() => setValidation(''), [lang()]);
  const owner = wallet === s.plan.owner;
  const active = s.status.state === 0 || s.status.state === 1;
  if (!active) return <section className="section"><p className="eyebrow">{L('Titular', 'Owner')}</p><h2>{s.status.state === 2 ? L('O plano foi liberado.', 'The plan has been executed.') : L('O plano está encerrado.', 'The plan is closed.')}</h2><p>{L('Este painel está em modo de consulta.', 'This panel is read-only.')} {s.status.state === 2 ? L('O sinal de vida não pode mais reativar o plano.', 'A check-in can no longer reactivate the plan.') : L('O plano não pode ser reativado; o titular mantém o direito de sacar o saldo não liberado.', 'The plan cannot be reactivated; the owner keeps the right to withdraw the unreleased balance.')}</p><OwnerLinks data={s} disabled={disabled} navigate={navigate}/></section>;
  const inGrace = s.status.state === 1;
  const deadline = inGrace ? s.status.grace_started + s.plan.config.grace_secs : s.status.last_check_in + s.plan.config.inactivity_secs;
  return <section className="section"><p className="eyebrow">{L('Titular', 'Owner')}</p><h2>{L('Um sinal seu faz diferença.', 'A sign from you makes a difference.')}</h2>{!owner && <p className="notice">{wallet ? L('Esta carteira não é titular deste plano.', 'This wallet does not own this plan.') : L('Conecte a carteira do titular para dar o sinal de vida.', "Connect the owner's wallet to check in.")}</p>}<div className="owner-check"><div className={inGrace ? "day-number grace-number" : "day-number"}>{Math.max(0, Math.ceil((Number(deadline) - Date.now() / 1000) / 86400))}<small>{inGrace ? L('dias até o fim do prazo de espera', 'days until the grace period ends') : L('dias até o sinal de vida', 'days until check-in')}</small><small>{L('Até', 'By')} {date(deadline)}</small></div><div><button disabled={disabled || !owner || !active} onClick={() => void action('check_in', [u64(s.id)])}>{s.status.state === 1 ? L('Estou aqui: cancelar o prazo de espera', "I'm here: cancel the grace period") : L('Estou aqui (sinal de vida)', "I'm here (check-in)")}</button><p>{L('Seu sinal de vida antes da liberação reativa o plano e apaga as confirmações dos guardiões.', 'Checking in before execution reactivates the plan and clears the guardians\' confirmations.')}</p></div></div>
      {active && !s.vault.released && <form className="deposit" onSubmit={e => { e.preventDefault(); setValidation(''); try { ownerAmount(value, s.asset.decimals); void action('deposit', depositArgs(s.id, wallet, value, s.asset.decimals), contracts.vault.contractId); } catch (e) { setValidation(explain(e)); } }}><h3>{s.vault.balance === 0n ? L('Falta depositar no cofre.', 'The vault still needs a deposit.') : L('Adicionar ao cofre', 'Add to the vault')}</h3><label htmlFor="deposit-value">{L('Valor em', 'Amount in')} {s.asset.symbol}</label><div className="inline"><input id="deposit-value" placeholder={L("Ex.: 10,50", "e.g. 10.50")} value={value} inputMode="decimal" required onChange={e => setValue(e.target.value)} disabled={disabled || !owner}/><button disabled={disabled || !owner}>{L('Depositar', 'Deposit')}</button></div>{validation && <p role="alert">{validation}</p>}<p>{L('Uma nova assinatura. O depósito não cria outro plano.', 'One new signature. A deposit does not create another plan.')}</p></form>}
      <OwnerLinks data={s} disabled={disabled} navigate={navigate}/>
      <div className="delivery"><h3>{L('Instruções para quem fica', 'Instructions for those who stay')}</h3><p>{L('Cite no testamento apenas o número do plano, a rede e o contrato público. Revise a referência com seu advogado.', 'In your will, cite only the plan number, the network and the public contract. Review the reference with your lawyer.')}</p><blockquote>{L(`Plano nº ${s.id} do protocolo Colofon, na rede de testes da Stellar. Registro:`, `Plan no. ${s.id} of the Colofon protocol, on the Stellar testnet. Registry:`)} <span className="identifier">{contracts.registry.contractId}</span>.</blockquote><details><summary>{L('Texto pronto para avisar guardiões e herdeiros', 'Ready-made message for guardians and heirs')}</summary><p>{L('Quem você nomeou não é avisado pelo Colofon. Copie, ajuste e envie por um canal seguro (nunca inclua chaves ou frases secretas).', 'The Colofon does not notify the people you named. Copy, adjust and send it through a safe channel (never include keys or recovery phrases).')}</p><textarea readOnly rows={7} value={L(`Olá! Escolhi você como pessoa de confiança no meu plano de herança digital (Colofon), plano nº ${s.id}, na rede de testes da Stellar.\n\nGuardião: se eu falecer, você poderá confirmar o falecimento usando a carteira que eu informei. Você não movimenta nenhum dinheiro.\nHerdeiro: guarde o kit que vou entregar em separado; ele é só seu e é o que permite receber sua parte.\n\nPágina pública do plano: ${typeof location === "undefined" ? "" : location.origin + location.pathname}#tela=publico&plano=${s.id}\nGuardião, abra aqui (plano nº ${s.id}): ${typeof location === "undefined" ? "" : location.origin + location.pathname}#tela=confirmar&plano=${s.id}\nPrecisa de ajuda? Fale comigo ou procure o inventariante.`, `Hi! I chose you as a trusted person in my digital inheritance plan (Colofon), plan no. ${s.id}, on the Stellar testnet.\n\nGuardian: if I pass away, you can confirm it using the wallet I gave. You cannot move any money.\nHeir: keep the kit I will hand you separately; it is yours alone and lets you receive your share.\n\nPublic plan page: ${typeof location === "undefined" ? "" : location.origin + location.pathname}#tela=publico&plano=${s.id}\nGuardian, open here (plan no. ${s.id}): ${typeof location === "undefined" ? "" : location.origin + location.pathname}#tela=confirmar&plano=${s.id}\nNeed help? Talk to me or to the executor.`)} onFocus={e => e.currentTarget.select()}/></details><p>{L('Entregue o link público aos guardiões e ao inventariante. Não inclua chaves ou segredos no testamento.', 'Give the public link to the guardians and the executor. Do not put keys or secrets in your will.')}</p><a href={'#' + new URLSearchParams({ tela: 'publico', plano: s.id }).toString()}>{L('Abrir referência pública ↗', 'Open public reference ↗')}</a></div>
    </section>;
}
/** What this role does and when, in order, with the step the plan is at highlighted. */
function RoleGuide({ role, data: s }: { role: 'guardian' | 'heir'; data: Snapshot }) {
  const n = s.plan.config.threshold;
  const estate = s.plan.config.destination[0] !== 'Heirs';
  const state = s.status.state;
  const steps: [string, string][] = role === 'guardian' ? [
    [L('Agora, com o titular vivo', 'Now, while the owner is alive'), L('Nada a fazer. Guarde o número do plano e mantenha o acesso à sua carteira. Você não movimenta o dinheiro.', 'Nothing to do. Keep the plan number and access to your wallet. You do not move the money.')],
    [L('Se o titular parar de dar sinal de vida', 'If the owner stops checking in'), L('Passado o prazo de inatividade, abre-se o prazo de espera (qualquer pessoa pode abri-lo). Só então a confirmação do falecimento fica disponível.', 'After the inactivity period, the grace period opens (anyone can open it). Only then can the death be confirmed.')],
    [L('Durante o prazo de espera', 'During the grace period'), L(`Em um computador, conecte sua carteira e confirme o falecimento só se tiver certeza. São necessárias ${n} confirmação(ões) de guardiões.`, `On a computer, connect your wallet and confirm the death only if you are certain. ${n} guardian confirmation(s) are needed.`)],
    [L('Depois da liberação', 'After release'), estate ? L('Os guardiões propõem e aprovam a conta do espólio (botão "Ver a designação"). Passado o prazo de contestação, o valor segue para ela.', 'The guardians propose and approve the estate account ("View the designation" button). After the challenge period, the funds go to it.') : L('O cofre paga ao destino registrado; os guardiões não têm mais nada a fazer.', 'The vault pays the registered destination; the guardians have nothing more to do.')],
  ] : [
    [L('Agora, com o titular vivo', 'Now, while the owner is alive'), L('Nada a fazer no app. Peça a quem criou o plano o número dele e, se o plano for privado, o seu kit. Envie a ele o endereço da sua carteira.', 'Nothing to do in the app. Ask whoever created the plan for its number and, if it is private, your kit. Send them your wallet address.')],
    [L('Se o titular falecer', 'If the owner dies'), L('Os guardiões confirmam o falecimento durante o prazo de espera. Você não precisa fazer nada nesta fase.', 'The guardians confirm the death during the grace period. You do not need to do anything in this phase.')],
    [L('Depois da liberação', 'After release'), estate ? L('O valor segue para a conta do espólio, que divide conforme o inventário. Você não recebe por este app: converse com o inventariante.', 'The funds go to the estate account, which divides them through probate. You do not claim through this app: talk to the executor.') : L('Abra seu kit aqui. O navegador gera a prova. Quando o envio patrocinado estiver disponível, você recebe sem pagar a taxa. O valor vai para a conta registrada no plano.', 'Open your kit here. Your browser generates the proof. When sponsored submission is available, you can claim without paying the fee. The funds go to the account registered in the plan.')],
  ];
  const current = role === 'guardian' ? (state === 0 ? 0 : state === 1 ? 2 : 3) : (state === 0 ? 0 : state === 1 ? 1 : 2);
  return <section className="role-guide" aria-label={L('O que faz este papel', 'What this role does')}><p className="eyebrow">{role === 'guardian' ? L('Seu papel como guardião', 'Your role as guardian') : L('Seu papel como herdeiro', 'Your role as heir')}</p><ol>{steps.map(([title, text], i) => <li key={i} aria-current={i === current ? 'step' : undefined}><strong>{title}{i === current ? ` · ${L('você está aqui', 'you are here')}` : ''}</strong><span>{text}</span></li>)}</ol></section>;
}
function Guardian({ data: s, wallet, disabled, action, designate }: ScreenProps & { designate: () => void }) {
  const [checks, setChecks] = useState([false, false, false]); const [typed, setTyped] = useState('');
  const sure = checks.every(Boolean) && typed === s.id;
  useEffect(() => { setChecks([false, false, false]); setTyped(''); }, [s.id, wallet, s.status.state]);
  const guardian = s.plan.config.guardians.includes(wallet);
  const confirmed = s.status.confirmations.includes(wallet);
  if (wallet && !guardian) return <section className="section"><p className="eyebrow">{L('Guardião', 'Guardian')}</p><h2>{L('Esta carteira não é guardiã deste plano.', 'This wallet is not a guardian of this plan.')}</h2><p>{L('Conecte a carteira que o titular escolheu como guardiã (use “Trocar” no topo da página). Nenhuma ação é oferecida a quem não é guardião.', 'Connect the wallet the owner chose as guardian (use “Switch” at the top of the page). No action is offered to anyone who is not a guardian.')} <HelpLink/></p></section>;
  const missingConfirmations = Math.max(0, s.plan.config.threshold - s.status.confirmations.filter(g => s.plan.config.guardians.includes(g)).length);
  return <section className="section"><p className="eyebrow">{L('Guardião', 'Guardian')}</p><h2>{L('Confirme só se tiver certeza.', 'Confirm only if you are certain.')}</h2><p>{L('O guardião não movimenta os ativos e não vê a lista dos herdeiros.', 'A guardian cannot move the assets and does not see the heir list.')}</p><details className="guide-card"><summary><GuideIcon/>{L('Como funciona, em 3 passos', 'How it works, in 3 steps')}</summary><ol><li>{L('Conecte a carteira que o titular escolheu como guardiã (a mesma de quando o plano foi criado). Se não tiver carteira, instale uma na tela de entrada.', 'Connect the wallet the owner named as guardian (the same one used when the plan was created). If you have none, install one on the sign-in screen.')}</li><li>{L('Só confirme depois de ter certeza do falecimento, por exemplo com a certidão de óbito. O app não desfaz a confirmação; só um sinal de vida do titular a apaga.', 'Only confirm once you are sure of the death, for example with the death certificate. The app cannot undo a confirmation; only an owner check-in clears it.')}</li><li>{L('Quando o número de confirmações combinado for atingido e o prazo de espera acabar, o plano pode ser liberado. Você não recebe nada e não mexe no dinheiro.', 'When the agreed number of confirmations is reached and the grace period ends, the plan can be released. You receive nothing and do not touch the money.')}</li></ol></details>{!guardian && <p className="notice">{wallet ? L('Esta carteira não é guardiã deste plano.', 'This wallet is not a guardian of this plan.') : L('Conecte a carteira de um guardião.', "Connect a guardian's wallet.")}</p>}{s.status.state === 1 ? <><p>{Number(s.status.grace_started + s.plan.config.grace_secs) > Date.now() / 1000 ? L('O prazo de espera termina em', 'The grace period ends on') : L('O prazo de espera terminou em', 'The grace period ended on')} <strong>{date(s.status.grace_started + s.plan.config.grace_secs)}</strong>. {L('Confira a certidão de óbito ou a informação da família.', 'Check the death certificate or the information from the family.')}</p>{[L('Verifiquei por uma fonte própria (certidão de óbito, a família ou o inventário).', 'I checked through my own source (death certificate, the family or probate).'), L('Sei que confirmar não libera nada agora e que um sinal de vida do titular cancela a confirmação.', 'I know that confirming releases nothing now and that an owner check-in cancels it.'), L('Ninguém está me pressionando a confirmar.', 'Nobody is pressuring me to confirm.')].map((text, i) => <label className="check" key={i}><input type="checkbox" checked={checks[i]} disabled={disabled || !guardian || confirmed} onChange={e => setChecks(c => c.map((v, j) => j === i ? e.target.checked : v))}/>{text}</label>)}<label htmlFor="confirm-plan">{L('Digite o número do plano para confirmar', 'Type the plan number to confirm')} ({s.id})</label><input id="confirm-plan" placeholder={L("Número do plano", "Plan number")} inputMode="numeric" autoComplete="off" value={typed} disabled={disabled || !guardian || confirmed} onChange={e => setTyped(e.target.value.replace(/\D/g, ''))}/><p className="privacy">{L('Se alguém pressiona você a confirmar, não confirme e procure ajuda. Isto não pode ser desfeito pelo app: só o sinal de vida do titular apaga a sua confirmação.', 'If someone pressures you to confirm, do not confirm and ask for help. This cannot be undone from the app: only the owner\'s check-in clears your confirmation.')}</p><div className="review-panel" role="group" aria-label={L('Revise antes de confirmar', 'Review before confirming')}><strong>{L('Antes de confirmar, revise', 'Before you confirm, review')}</strong><ul><li>{L('O que acontece: sua confirmação fica registrada e conta para o total exigido pelo plano.', 'What happens: your confirmation is recorded on the network and counts toward the required number of confirmations.')}</li><li>{L('O que não se desfaz pelo app: só um sinal de vida do titular apaga a sua confirmação.', 'What the app cannot undo: only an owner check-in clears your confirmation.')}</li></ul></div><button className="danger" disabled={disabled || !guardian || !sure || confirmed} onClick={() => void action('confirm_death', [u64(s.id), address(wallet)])}>{confirmed ? L('Sua confirmação está registrada', 'Your confirmation is recorded') : L('Confirmar falecimento', 'Confirm death')}</button>{confirmed && <p className="notice" role="status"><strong>{L('Registrado.', 'Recorded.')}</strong> {missingConfirmations === 0 ? L('O número de confirmações combinado foi atingido; agora vale o prazo de espera.', 'The agreed number of confirmations was reached; the grace period now applies.') : L(`Falta${missingConfirmations === 1 ? '' : 'm'} ${missingConfirmations} confirmação(ões).`, `${missingConfirmations} more confirmation(s) needed.`)}</p>}<Why text={confirmed || sure ? '' : !wallet ? L('Conecte a carteira de um guardião para confirmar.', 'Connect a guardian\'s wallet to confirm.') : !guardian ? L('Esta carteira não é guardiã deste plano.', 'This wallet is not a guardian of this plan.') : !checks.every(Boolean) ? L('Marque as três verificações acima.', 'Tick the three checks above.') : L('Digite o número do plano para liberar o botão.', 'Type the plan number to enable the button.')}/><p>{L('Isso não libera os ativos imediatamente. Um sinal de vida antes da liberação apaga sua confirmação.', 'This does not release the assets immediately. A check-in before execution clears your confirmation.')}</p></> : <p className="notice">{L('A confirmação de falecimento só está disponível durante o prazo de espera.', 'Death confirmation is only available during the grace period.')}</p>}{s.status.state === 2 && s.plan.config.destination[0] !== 'Trust' && <button disabled={disabled} onClick={designate}>{s.estate ? L('Ver a designação →', 'View the designation →') : L('Designar a conta do espólio →', 'Designate the estate account →')}</button>}</section>;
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
  useEffect(() => setNotice(''), [lang()]);
  const p = s.proposal;
  useEffect(() => () => { ++fileVersion.current; }, []);
  useEffect(() => { ++fileVersion.current; setDoc(null); setFilename(''); setReplace(false); setContest(false); setReason(''); }, [s.id, wallet, p ? hex(p.doc_hash) : '', p?.account]);
  const finalProposal = !!p && p.ready_at > 0n && Number(p.ready_at) <= Math.floor(Date.now() / 1000);
  const eligible = !finalProposal && s.status.state === 2 && s.plan.config.destination[0] !== 'Trust' && s.plan.config.guardians.includes(wallet) && !s.estate;
  const matching = !!doc && !!p && hex(doc) === hex(p.doc_hash);
  async function file(e: React.ChangeEvent<HTMLInputElement>) {
    const version = ++fileVersion.current; setDoc(null); setNotice(''); const f = e.target.files?.[0]; setFilename(f?.name || '');
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) { setNotice(L('Escolha um documento de até 25 MB.', 'Choose a document up to 25 MB.')); return; }
    try { const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())); if (version === fileVersion.current) setDoc(digest); } catch { if (version === fileVersion.current) setNotice(L('Não foi possível ler o documento.', 'Could not read the document.')); }
  }
  return <section className="section"><p className="eyebrow">{L('Designação do espólio', 'Estate designation')}</p><h2>{L('Uma conta, o mesmo documento.', 'One account, the same document.')}</h2><p className="privacy">{L('A conta do espólio é uma carteira controlada pelo inventariante: peça a ele o endereço, e confira o documento que o nomeia (alvará ou escritura) antes de aprovar.', 'The estate account is a wallet controlled by the executor: ask them for the address, and check the document naming them (court order or probate deed) before approving.')}</p><p>{L('O documento fica neste navegador. A rede registra apenas um código que permite conferir se o arquivo é o mesmo.', 'The document stays in this browser. Only a code used to verify the file is recorded on the network.')}</p>{!eligible && <p className="notice">{s.estate || finalProposal ? L('A designação já é definitiva. Atualize a consulta para conferir o recebimento.', 'The designation is already final. Refresh to check the payment.') : L('É preciso ser guardião, com o plano liberado e sem destino fixo.', 'You must be a guardian, with the plan executed and no fixed destination.')}</p>}
    {p && <div className="document"><h3>{L('Proposta registrada', 'Recorded proposal')}</h3><p className="identifier">{p.account}</p><p className="identifier">SHA-256 · {hex(p.doc_hash)}</p><p>{p.approvals.length} {L('de', 'of')} {s.plan.config.threshold} {L('aprovações.', 'approvals.')}</p>{p.ready_at > 0n && <p>{L('Contestação até', 'Challenge until')} {date(p.ready_at)}.</p>}</div>}
    {!(s.estate || finalProposal) && <>
    <label htmlFor="document-file">{p ? L('Carregue a cópia recebida para conferir ou propor outra conta', 'Load the copy you received to check it or propose another account') : L('Documento que nomeia o inventariante ou executor', 'Document appointing the executor or personal representative')}</label><input id="document-file" type="file" disabled={disabled || !eligible} onChange={e => void file(e)}/>{filename && <p>{filename}</p>}{doc && <p className="identifier">SHA-256 · {hex(doc)}</p>}{p && doc && <p className={matching ? 'match' : 'mismatch'} role="status">{matching ? L('✓ O documento confere com a proposta.', '✓ The document matches the proposal.') : L('O documento não confere. A aprovação continua bloqueada.', 'The document does not match. Approval stays blocked.')}</p>}{notice && <p role="alert">{notice}</p>}
    {p && <><button disabled={disabled || !eligible || !matching || p.approvals.includes(wallet) || p.ready_at > 0n} onClick={() => void action('approve_estate', [u64(s.id), address(wallet), address(p.account), hashArg(p.doc_hash)])}>{p.approvals.includes(wallet) ? L('Sua aprovação está registrada', 'Your approval is recorded') : L('Aprovar esta conta e documento', 'Approve this account and document')}</button><div className="contest"><label htmlFor="contest-reason">{L('Motivo da contestação (fica apenas nesta página)', 'Reason for the challenge (stays on this page only)')}</label><textarea id="contest-reason" placeholder={L("Descreva o que precisa ser conferido", "Describe what needs to be checked")} value={reason} disabled={disabled || !eligible} onChange={e => setReason(e.target.value)}/><label className="check"><input type="checkbox" checked={contest} disabled={disabled || !eligible} onChange={e => setContest(e.target.checked)}/>{L('Entendo que a contestação cancela a proposta e suas aprovações.', 'I understand that a challenge cancels the proposal and its approvals.')}</label><button className="danger" disabled={disabled || !eligible || !contest || !reason.trim()} onClick={() => void action('contest_estate', [u64(s.id), address(wallet)])}>{L('Contestar proposta', 'Challenge proposal')}</button></div></>}
    <form onSubmit={e => { e.preventDefault(); if (doc && validAccount(account)) void action('propose_estate', [u64(s.id), address(wallet), address(account), hashArg(doc)]); }}><h3>{p ? L('Substituir a proposta', 'Replace the proposal') : L('Propor a conta do espólio', 'Propose the estate account')}</h3><label htmlFor="estate-account">{L('Endereço público da conta do espólio', 'Public address of the estate account')}</label><input id="estate-account" className="identifier" value={account} disabled={disabled || !eligible} onChange={e => setAccount(e.target.value.trim())} required placeholder={L('Cole o endereço público da conta', 'Paste the public account address')}/>{p && <label className="check"><input type="checkbox" checked={replace} disabled={disabled || !eligible} onChange={e => setReplace(e.target.checked)}/>{L('Entendo que esta proposta substitui a anterior e zera as aprovações.', 'I understand that this proposal replaces the previous one and resets the approvals.')}</label>}<button disabled={disabled || !eligible || !doc || !validAccount(account) || (!!p && !replace)}>{L('Propor esta conta', 'Propose this account')}</button></form>
    </>}
  </section>;
}
function Receive({ data: s, disabled, action }: Omit<ScreenProps, 'wallet'>) {
  const [fileHash, setFileHash] = useState('');
  const [error, setError] = useState('');
  const fileVersion = useRef(0);
  useEffect(() => () => { ++fileVersion.current; }, []);
  useEffect(() => { ++fileVersion.current; setFileHash(''); setError(''); }, [s.id, s.proposal?.account, s.proposal ? hex(s.proposal.doc_hash) : '']);
  useEffect(() => setError(''), [lang()]);
  const privateMode = s.plan.config.destination[0] === 'Heirs';
  const trust = s.plan.config.destination[0] === 'Trust';
  const canReceive = !!s.estate && s.status.state === 2 && !privateMode && s.vault.balance > 0n;
  return <section className="section"><p className="eyebrow">{L('Recebimento', 'Payment')}</p><h2>{privateMode ? L('O que sobrar segue ao espólio.', 'What is left goes to the estate.') : L('O valor segue ao destino registrado.', 'The funds go to the registered destination.')}</h2><p>{L('Qualquer carteira pode pagar a taxa. Os ativos só vão para a conta registrada; a carteira que envia não pode escolher outro destino.', 'Any wallet can pay the fee. The assets only go to the registered account; the sending wallet cannot choose another destination.')}</p><dl className="detail-list"><dt>{L('Conta de destino', 'Destination account')}</dt><dd className="identifier">{s.estate?.[0] || s.proposal?.account || (privateMode ? L('Conta do espólio ainda não designada', 'Estate account has yet to be designated') : L('Aguardando proposta dos guardiões', 'Awaiting the guardians\' proposal'))}</dd><dt>{privateMode ? L('Ainda no cofre', 'Still in the vault') : L('Valor disponível', 'Available amount')}</dt><dd>{money(s.vault.balance, s.asset.decimals)} {s.asset.symbol}</dd></dl>{!trust && s.proposal && <><p className="identifier">{L('Documento', 'Document')} · {hex(s.proposal.doc_hash)}</p><label htmlFor="receive-document">{L('Conferir uma cópia do documento', 'Check a copy of the document')}</label><input id="receive-document" type="file" disabled={disabled} onChange={async e => { const version = ++fileVersion.current; setFileHash(''); setError(''); const f = e.target.files?.[0]; if (!f) return; if (f.size > 25 * 1024 * 1024) { setError(L('Escolha um documento de até 25 MB.', 'Choose a document up to 25 MB.')); return; } try { const digest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))); if (version === fileVersion.current) setFileHash(digest); } catch { if (version === fileVersion.current) setError(L('Não foi possível ler o arquivo.', 'Could not read the file.')); } }}/>{fileHash && <p role="status">{fileHash === hex(s.proposal.doc_hash) ? L('✓ O documento confere.', '✓ The document matches.') : L('O documento não confere com a proposta.', 'The document does not match the proposal.')}</p>}{error && <p role="alert">{error}</p>}</>}{privateMode ? <Sweep data={s} disabled={disabled} action={action}/> : <><p>{nextStep(s)}</p><button disabled={disabled || !canReceive} onClick={() => void action('claim_estate', [u64(s.id)], contracts.vault.contractId)}>{paid(s) ? L('Pagamento concluído', 'Payment complete') : trust ? L('Receber na conta do trust', 'Receive in the trust account') : L('Receber no espólio', 'Receive in the estate')}</button><Why text={canReceive ? '' : !s.estate ? L('Os guardiões ainda não designaram a conta do espólio.', 'The guardians have not designated the estate account yet.') : s.status.state !== 2 ? L('O plano ainda não foi liberado.', 'The plan has not been released yet.') : s.vault.balance <= 0n ? L('Não há saldo a receber.', 'There is no balance to receive.') : ''}/></>}<p>{L('Se a conta ainda não aceita o ativo, o responsável pela conta deve autorizar essa moeda na carteira de destino antes do recebimento.', 'If the account does not accept the asset yet, its holder must allow that currency in the destination wallet before the payment.')}</p></section>;
}
/** For the executor (inventariante): what to gather, what the app does not do, and a printable record. */
function ExecutorGuide({ data: s }: { data: Snapshot }) {
  return <section className="section executor-guide" aria-labelledby="executor-title">
    <p className="eyebrow">{L('Inventariante', 'Executor')}</p>
    <h2 id="executor-title">{L('Seu papel, passo a passo', 'Your role, step by step')}</h2>
    <p>{L('Quem recebe pelo espólio é a pessoa que administra o inventário. O app só mostra a designação e o pagamento; o resto é com você e seu advogado.', 'Whoever receives for the estate is the person who administers probate. The app only shows the designation and the payment; the rest is up to you and your lawyer.')}</p>
    <ol>
      <li>{L('Reúna: certidão de óbito, documento que nomeia o inventariante (alvará ou escritura de inventário), seus documentos pessoais e o número do plano.', 'Gather: the death certificate, the document naming the executor (court order or probate deed), your personal documents and the plan number.')}</li>
      <li>{L('Confira que a conta do espólio designada pelos guardiões é a sua e que o hash do documento corresponde ao que você apresentou.', 'Check that the estate account designated by the guardians is yours and that the document hash matches what you presented.')}</li>
      <li>{L('Depois do prazo de contestação, qualquer pessoa pode acionar o pagamento; confira o saldo recebido.', 'After the challenge period, anyone can trigger the payment; check the balance received.')}</li>
    </ol>
    <p className="privacy">{L('O app não converte para reais, não calcula ITCMD nem Imposto de Renda e não declara nada à Receita. Isso é feito fora dele, com um provedor autorizado e seu contador ou advogado.', 'The app does not convert to reais, does not calculate ITCMD or income tax and files nothing with the tax authority. That is done outside it, with an authorized provider and your accountant or lawyer.')}</p>
    <button className="secondary" onClick={() => window.print()}>{L('Imprimir ou salvar um comprovante', 'Print or save a record')}</button>
    <p className="privacy">{L(`Plano nº ${s.id}, rede de testes, lido em ${new Date(s.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' })}.`, `Plan no. ${s.id}, testnet, read on ${new Date(s.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' })}.`)}</p>
  </section>;
}
function Sweep({ data: s, disabled, action }: Omit<ScreenProps, 'wallet'>) {
  const block = sweepBlock(s);
  return <><p>{L('Este é um plano de partes privadas. Cada herdeiro recebe a própria parte com uma prova. Depois da janela, o que não foi recebido pode ser enviado de uma vez à conta do espólio.', 'This is a private-shares plan. Each heir claims their own share with a proof. After the window, whatever was not claimed can be sent to the estate account in one go.')}</p>
    {s.vault.released && !s.vault.swept && <p>{L('Já recebido pelos herdeiros:', 'Already claimed by heirs:')} <strong>{money(s.vault.paid, s.asset.decimals)}</strong> {L('de', 'of')} {money(s.vault.frozen, s.asset.decimals)} {s.asset.symbol}.</p>}
    {block && <p className="notice">{block}</p>}
    <button disabled={disabled || !!block} onClick={() => void action('sweep', [u64(s.id)], contracts.vault.contractId)}>{L('Enviar o restante ao espólio', 'Send the rest to the estate')}</button>
    {!block && <p>{L('Depois deste envio, nenhum herdeiro poderá mais receber a parte.', 'After this is sent, no heir will be able to claim their share.')}</p>}</>;
}
function Heir({ data: s, wallet, disabled, action, run, progress, sponsored }: ScreenProps & { run: (f: () => Promise<void>) => Promise<void>; progress: (s: string) => void; sponsored?: (hash: string) => Promise<void> }) {
  const [recipient, setRecipient] = useState(wallet);
  const [proof, setProof] = useState<HeirProof | null>(null);
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState<bigint | null>(null);
  const [needsTrust, setNeedsTrust] = useState(false);
  const version = useRef(0);
  const pasted = useRef<HTMLTextAreaElement>(null);
  const [sponsor, setSponsor] = useState(false);
  useEffect(() => () => { ++version.current; }, []);
  useEffect(() => setProblem(''), [lang()]);
  useEffect(() => { let live = true; if (ready !== null) void sponsorAvailable().then(ok => { if (live) setSponsor(ok); }); return () => { live = false; }; }, [ready]);
  const [kind, root] = s.plan.config.destination;
  if (kind !== 'Heirs') return <section className="section"><p className="eyebrow">{L('Herdeiro', 'Heir')}</p><h2>{L('Este plano não tem partes privadas.', 'This plan has no private shares.')}</h2><p>{L('O valor segue para a conta do espólio ou do trust, que faz a divisão conforme o inventário.', 'The funds go to the estate or trust account, which divides them according to probate.')}</p></section>;
  if (paid(s)) return <section className="section"><p className="eyebrow">{L('Herdeiro', 'Heir')}</p><h2>{L('Não há mais partes a receber.', 'There are no more shares to claim.')}</h2><p>{s.vault.swept ? L('O restante já foi enviado ao espólio.', 'The rest has already been sent to the estate.') : L('Todo o valor deste plano já foi entregue.', 'Everything in this plan has already been delivered.')}</p></section>;
  const open = s.status.state === 2 && s.vault.released && !s.vault.swept;
  const reset = () => { setReady(null); setNeedsTrust(false); };
  async function files(e: React.ChangeEvent<HTMLInputElement>) {
    const current = ++version.current; reset(); setProof(null); setProblem('');
    const chosen = Array.from(e.target.files || []);
    if (!chosen.length) return;
    try {
      if (chosen.length !== 2 || chosen.some(f => f.size > 64 * 1024)) throw new AppError(L('Selecione juntos os dois arquivos: proof.json e public.json.', 'Select both files together: proof.json and public.json.'));
      const parsed = parseProof(await Promise.all(chosen.map(f => f.text())));
      if (current === version.current) setProof(parsed);
    } catch (error) { if (current === version.current) setProblem(explain(error)); }
  }
  /** Reads the kit, builds the proof in this browser and checks it. The kit lives only in this function. */
  async function buildProof(text: string, clear: () => void) {
    reset(); setProof(null); setProblem('');
    let kit = readKit(text); clear();
    checkKitFits(kit, { id: s.id, registry: contracts.registry.contractId, network: 'testnet' });
    const stages: Record<Stage, string> = { download: L('Baixando os arquivos da prova…', 'Downloading the proof files…'), prove: L('Gerando a sua prova. Pode levar alguns segundos, ou até um minuto; não feche a página.', 'Building your proof. It can take a few seconds, or up to a minute; do not close the page.'), verify: L('Conferindo a prova…', 'Checking the proof…') };
    const built = await proveInBrowser(kit, st => progress(stages[st]));
    const to = kit.recipient; kit = null as unknown as Kit;
    setProof(built); setRecipient(to);
    await check(built, to);
  }
  /** The keeper submits the claim and pays the fee: no wallet and no XLM needed. The proof binds the recipient. */
  async function sponsoredAction() {
    if (!proof) throw new AppError(L('Carregue o seu kit.', 'Load your kit.'));
    progress(L('Enviando a sua reivindicação…', 'Sending your claim…'));
    const sent = await sponsoredClaim(s.id, recipient, proof);
    reset(); setProof(null);
    await sponsored?.(sent.hash);
  }
  async function kitFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; const input = e.target;
    if (!file) return;
    await run(async () => { try { await buildProof(await file.text(), () => {}); } finally { input.value = ''; } });
  }
  async function check(chosen = proof, to = recipient) {
    reset();
    if (!chosen) throw new AppError(L('Carregue o seu kit.', 'Load your kit.'));
    if (!validAccount(to)) throw new AppError(L('Informe a conta que a prova paga.', 'Enter the account the proof pays.'));
    const value = checkClaim(chosen, { id: s.id, root: root as bigint, frozen: s.vault.frozen, paid: s.vault.paid }, to);
    if (await isNullifierUsed(BigInt(s.id), chosen.nullifier)) throw new AppError(L('Esta parte já foi recebida.', 'This share has already been claimed.'));
    try { await read<bigint>(s.plan.config.asset, 'balance', [address(to)]); }
    catch (e) { if (/#13\b/.test(String(e))) setNeedsTrust(true); throw e; }
    setReady(value); progress(L('Prova conferida. Revise o valor e a conta antes de assinar.', 'Proof checked. Review the amount and account before signing.'));
  }
  return <section className="section"><p className="eyebrow">{L('Herdeiro', 'Heir')}</p><h2>{L('A sua parte, só para a sua conta.', 'Your share, only to your account.')}</h2>
    <p>{L('Para receber você precisa do kit que o titular entregou (um arquivo ou uma folha só sua) e, para concluir, ou uma carteira Stellar para assinar, ou o envio sem taxa feito pelo próprio serviço do Colofon, quando estiver disponível. O app gera a sua prova aqui, no seu navegador, em alguns segundos (em aparelhos mais simples, até cerca de um minuto). O kit não sai do seu aparelho.', 'To claim you need the kit the owner gave you (a file or a sheet that is yours alone) and, to finish, either a Stellar wallet to sign or the fee-free sending done by the Colofon service itself, when it is available. The app builds your proof here, in your browser, in a few seconds (up to about a minute on simpler devices). The kit never leaves your device.')}</p>
    {!open && <p className="notice">{L('O recebimento só abre depois que o plano é liberado.', 'Claims only open after the plan is executed.')}</p>}
    <label htmlFor="heir-kit">{L('Seu kit', 'Your kit')}</label><input id="heir-kit" type="file" accept=".txt,.json,text/plain,application/json" disabled={disabled || !open} onChange={e => void kitFile(e)}/>
    <details><summary>{L('Prefere colar o texto do kit?', 'Prefer to paste the kit text?')}</summary><textarea id="heir-kit-text" ref={pasted} rows={6} autoComplete="off" spellCheck={false} disabled={disabled || !open} aria-label={L('Texto do kit', 'Kit text')}/><button type="button" className="secondary" disabled={disabled || !open} onClick={() => void run(() => buildProof(pasted.current?.value || '', () => { if (pasted.current) pasted.current.value = ''; }))}>{L('Gerar minha prova', 'Build my proof')}</button></details>
    <p>{L('O kit contém o seu segredo. Ele é lido só nesta página para gerar a prova; não é enviado, guardado nem registrado. Não o mande para ninguém.', 'The kit holds your secret. It is read only on this page to build the proof; it is not sent, saved or logged. Do not send it to anyone.')}</p>
    <details><summary>{L('Já tenho os arquivos da prova (avançado)', 'I already have the proof files (advanced)')}</summary><label htmlFor="proof-files">{L('Arquivos da prova: proof.json e public.json', 'Proof files: proof.json and public.json')}</label><input id="proof-files" type="file" multiple accept=".json,application/json" disabled={disabled || !open} onChange={e => void files(e)}/><p>{L('Para quem gerou a prova fora do app com o gerador de linha de comando. Não carregue aqui o arquivo com o segredo.', 'For those who built the proof outside the app with the command-line generator. Do not load the file with the secret here.')}</p></details>
    {proof && <p>{L('Prova do plano nº', 'Proof for plan no.')} {String(proof.planId)}, {L('para uma parte de', 'for a share of')} {(proof.bps / 100).toLocaleString(locale())}%.</p>}
    {problem && <p className="notice error" role="alert">{problem}</p>}
    <label htmlFor="proof-recipient">{L('Conta que a prova paga', 'Account the proof pays')}</label><input id="proof-recipient" className="identifier" value={recipient} disabled={disabled || !open} placeholder={L('Cole o endereço público da conta', 'Paste the public account address')} onChange={e => { setRecipient(e.target.value.trim()); reset(); }}/>
    <p>{L('Qualquer carteira pode assinar e pagar a taxa. O valor só vai para a conta acima.', 'Any wallet can sign and pay the fee. The funds only go to the account above.')}</p>
    {needsTrust && <div className="notice"><p>{L('Esta conta ainda não aceita', 'This account does not accept')} {s.asset.symbol}{L('.', ' yet.')}{s.asset.classic && <> {L('Emissor:', 'Issuer:')} <span className="identifier">{s.asset.classic.issuer}</span></>}</p>{recipient === wallet && s.asset.classic && !isSmartAccount(wallet) ? <button type="button" disabled={disabled} onClick={() => void run(async () => { await addTrustline(wallet, s.asset.classic!.code, s.asset.classic!.issuer, progress); setNeedsTrust(false); progress(L('Recebimento autorizado. Confira a prova novamente.', 'Trustline created. Check the proof again.')); })}>{L('Autorizar o recebimento (trustline)', 'Allow receiving (trustline)')}</button> : <p>{L('O responsável pela conta precisa autorizar o recebimento do ativo (trustline) antes.', 'The account holder needs to create the trustline first.')}</p>}</div>}
    {ready === null ? <><button disabled={disabled || !open || !proof || !recipient} onClick={() => void run(check)}>{L('Conferir prova', 'Check proof')}</button><Why text={!open ? L('O recebimento só abre depois que o plano é liberado.', 'Claims only open after the plan is released.') : !proof ? L('Escolha o seu kit para o app gerar a prova.', 'Choose your kit so the app can build the proof.') : !recipient ? L('Informe a conta que vai receber.', 'Enter the account that will receive.') : ''}/></>
      : <div className="review"><p>{L('Você vai receber', 'You will receive')} <strong>{money(ready, s.asset.decimals)} {s.asset.symbol}</strong> {L('na conta', 'in account')} <span className="identifier">{recipient}</span>.</p><p>{L('Na rede pública ficam visíveis esta conta, a parte e o valor. Os outros herdeiros continuam ocultos.', 'This account, the share and the amount become visible on the public network. The other heirs stay hidden.')}</p>{sponsor && <><button disabled={disabled || !open} onClick={() => void run(sponsoredAction)}>{L('Receber minha parte, sem assinar e sem taxa', 'Claim my share, no signing and no fee')}</button><p>{L('O serviço do Colofon envia por você e paga a taxa. Ele não vê o seu segredo e só consegue pagar a conta acima. Se preferir, assine com a sua carteira.', 'The Colofon service sends it for you and pays the fee. It never sees your secret and can only pay the account above. If you prefer, sign with your wallet.')}</p></>}<button className={sponsor ? 'secondary' : undefined} disabled={disabled || !wallet || !open} onClick={() => void action('claim_zk', claimArgs(recipient, proof!), contracts.vault.contractId)}>{wallet ? (sponsor ? L('Prefiro assinar com a minha carteira', 'I prefer to sign with my wallet') : L('Receber minha parte', 'Claim my share')) : sponsor ? L('Ou conecte uma carteira para assinar', 'Or connect a wallet to sign') : L('Conecte a carteira para assinar', 'Connect a wallet to sign')}</button></div>}
  </section>;
}
function DashboardGuide({ view }: { view: View }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const guides: Record<View, string[]> = {
    conta: [
      L("Como encontrar seus planos", "How to find your plans"),
      L("Confira primeiro se algum plano pede sua atenção. O cartão mostra seu papel e a próxima data importante.", "First check whether a plan needs your attention. Each card shows your role and the next important date."),
      L("Para localizar um plano pelo número, use a consulta. Se você recebeu uma carta como herdeiro, adicione o número em “Planos recebidos como herdeiro”.", "To find a plan by number, use the lookup field. If you received a letter as an heir, add its number under “Plans received as heir”."),
    ],
    publico: [
      L("Como consultar um plano", "How to look up a plan"),
      L("Digite o número que aparece na carta ou nas instruções de quem criou o plano.", "Enter the number in the letter or instructions from the person who created the plan."),
      L("Clique em Consultar e conecte a carteira do titular ou de um guardião para ver a situação e os registros.", "Select Look up and connect the wallet of the owner or a guardian to see the status and records."),
    ],
    titular: [
      L("Como acompanhar seu plano", "How to manage your plan"),
      L("Abra seu plano pelo número e confira a data do próximo sinal de vida.", "Look up your plan by number and check when your next check-in is due."),
      L("Para dar sinal de vida ou alterar o plano, conecte a carteira que usou para criá-lo. Confira a operação antes de autorizar.", "To check in or change the plan, connect the wallet you used to create it. Review the action before approving it."),
    ],
    confirmar: [
      L("Como revisar uma comunicação", "How to review a notice"),
      L("Consulte o número do plano e confira se você é uma das pessoas escolhidas para confirmar o falecimento.", "Look up the plan and check whether you were chosen to confirm the death."),
      L("Verifique a informação por uma fonte de confiança. Abrir a tela permite ler os detalhes. A confirmação exige sua decisão e autorização na carteira.", "Verify the information with a trusted source. Opening this screen lets you review the details. Confirmation requires your decision and wallet approval."),
    ],
    designar: [
      L("Como indicar a conta do espólio", "How to name the estate account"),
      L("Confira com o responsável pelo inventário o documento e o endereço público da conta que deve receber o valor.", "Check the document and the receiving account address with the person handling the estate."),
      L("Se já houver uma proposta, compare o endereço e o documento antes de aprovar. Se houver divergência, consulte as opções para contestar.", "If a proposal already exists, compare the address and document before approving it. If they differ, check the options for challenging it."),
    ],
    parte: [
      L("Como consultar sua parte", "How to check your share"),
      L("Procure o número do plano na carta que você recebeu. Consulte a situação para saber se o recebimento já está disponível.", "Find the plan number in your letter. Look up its status to see whether you can claim your share."),
      L("Quando o recebimento estiver disponível, use a conta indicada no seu kit e os arquivos solicitados na tela. Guarde seu segredo de recuperação em particular.", "When claims open, use the account in your kit and the files requested on screen. Keep your recovery secret private."),
    ],
    receber: [
      L("Como receber pelo espólio", "How to receive for the estate"),
      L("Consulte o plano e confira a conta de destino antes de continuar.", "Look up the plan and check the destination account before continuing."),
      L("Verifique as condições de liberação e o valor disponível. Revise o destino antes de autorizar o recebimento.", "Check the release conditions and available amount. Review the destination before authorizing receipt."),
    ],
    cofre: [
      L("Como movimentar o cofre", "How to use the vault"),
      L("Confira o saldo e selecione depósito ou retirada, conforme as opções disponíveis para seu plano.", "Check the balance and select deposit or withdrawal from the options available for your plan."),
      L("Informe o valor na moeda indicada e confira a operação antes de autorizar na carteira do titular.", "Enter the amount in the currency shown and review the action before approving it in the owner’s wallet."),
    ],
    editar: [
      L("Como alterar o plano", "How to edit your plan"),
      L("Confira os dados atuais. Para mudar uma pessoa de confiança, peça o endereço público da carteira dela.", "Review the current details. To change a trusted person, ask for their public wallet address."),
      L("Confira as pessoas, a quantidade de confirmações e os prazos antes de salvar com a carteira do titular.", "Check the people, required confirmations and time periods before saving with the owner’s wallet."),
    ],
    encerrar: [
      L("Como encerrar o plano", "How to close your plan"),
      L("Confira o número do plano, seu saldo e as condições de encerramento exibidas na tela.", "Check the plan number, its balance and the closing conditions shown on screen."),
      L("Leia o efeito do encerramento. Se decidir prosseguir, digite a palavra solicitada e revise a operação na carteira.", "Read what closing the plan will do. If you decide to proceed, enter the requested word and review the action in your wallet."),
    ],
    ajuda: [
      L("Como encontrar ajuda", "How to find help"),
      L("Abra um assunto pelo título para ler a explicação.", "Open a topic by its title to read the explanation."),
      L("Use Atendimento para ver os canais disponíveis. Relatos no GitHub são públicos. Evite incluir dados pessoais ou informações de recuperação.", "See Support for the available contact channels. GitHub reports are public. Leave out personal details and recovery information."),
    ],
    criar: [
      L("Como preencher seu plano", "How to fill in your plan"),
      L("Escolha a moeda de teste e quanto deseja guardar. Depois, escolha a conta que receberá esse valor quando o plano for liberado.", "Choose the test currency and how much to save. Then choose where the funds should go when the plan is released."),
      L("Peça o endereço público às pessoas de confiança. Elas podem copiá-lo na opção “Receber” da carteira. Use apenas o endereço público, nunca a frase de recuperação.", "Ask your trusted people for their public addresses. They can copy them from the Receive option in their wallets. Use only the public address, never the recovery phrase."),
      L("Defina de quanto em quanto tempo você vai dar sinal de vida e quanto tempo o plano deve aguardar depois. Confira no resumo quando o valor poderá ser liberado.", "Choose how often you will check in and how long the plan should wait afterwards. The summary explains when the funds can be released."),
      L("Revise os dados. Sua carteira pedirá duas confirmações separadas, uma para criar o plano e outra para depositar.", "Review the details. Your wallet will ask for two separate approvals, one to create the plan and one to deposit."),
    ],
  };
  const [title, ...steps] = guides[view];
  return <>
    <button type="button" className="secondary create-guide-trigger" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      <GuideIcon/>{L('Como usar', 'How to use')}
    </button>
    <dialog ref={dialog} className="create-guide-dialog" aria-labelledby="dashboard-guide-title">
      <h2 id="dashboard-guide-title">{title}</h2>
      <ol>{steps.map(step => <li key={step}>{step}</li>)}</ol>
      <button type="button" onClick={() => dialog.current?.close()}>{L('Fechar guia', 'Close guide')}</button>
    </dialog>
  </>;
}
function Create({ wallet, disabled, run, call, progress, complete }: { wallet: string; disabled: boolean; run: (f: () => Promise<void>) => Promise<void>; call: (c: string, m: string, a: Parameters<typeof invoke>[3]) => ReturnType<typeof invoke>; progress: (s: string) => void; complete: (id: string) => Promise<void> }) {
  const [input, setInput] = useState<CreateInput>({ asset: Asset.native().contractId(Networks.TESTNET), value: '', guardians: ['', '', ''], threshold: 2, inactivity: 90, grace: 30, challenge: 14, trust: '', mode: 'Designated' });
  const [review, setReview] = useState(false);
  const [otherAsset, setOtherAsset] = useState(false);
  const [created, setCreated] = useState(() => localStorage.getItem('colofon:created-plan') || '');
  const [balance, setBalance] = useState<bigint | null>(null);
  const [token, setToken] = useState<Awaited<ReturnType<typeof assetInfo>> | null>(null);
  const [needsTrust, setNeedsTrust] = useState(false);
  function change<K extends keyof CreateInput>(key: K, value: CreateInput[K]) { setInput(s => ({ ...s, [key]: value })); setReview(false); setBalance(null); setNeedsTrust(false); if (key === 'asset') setToken(null); }
  async function submit() {
    if (!wallet) throw new AppError(L('Conecte a carteira do titular.', 'Connect the owner\'s wallet.'));
    validateCreate(input, wallet);
    const meta = await assetInfo(input.asset); setToken(meta); amount(input.value, meta.decimals);
    let available: bigint;
    try { available = await read<bigint>(input.asset, 'balance', [address(wallet)]); }
    catch (e) { if (/#13\b/.test(String(e)) && meta.classic) setNeedsTrust(true); throw e; }
    setNeedsTrust(false);
    setBalance(available);
    if (available < amount(input.value, meta.decimals)) throw new AppError(L('Sua carteira não tem saldo suficiente para este depósito.', 'Your wallet does not have enough balance for this deposit.'));
    if (!review) { setReview(true); progress(L('Confira o resumo e o saldo antes de criar o plano.', 'Check the summary and balance before creating the plan.')); return; }
    const result = await call(contracts.registry.contractId, 'create_plan', [address(wallet), configScVal(input)]);
    const newId = String(result.value); planId(newId);
    localStorage.setItem('colofon:created-plan', newId); setCreated(newId);
    // Persist and expose the plan before asking for the second signature.
    progress(L(`Plano nº ${newId} criado. Falta assinar o depósito.`, `Plan no. ${newId} created. The deposit still needs your signature.`));
    try {
      await call(contracts.vault.contractId, 'deposit', depositArgs(newId, wallet, input.value, meta.decimals));
      localStorage.removeItem('colofon:created-plan');
      await complete(newId); progress(L('Plano criado e depósito confirmado. Guarde as instruções de entrega.', 'Plan created and deposit confirmed. Keep the delivery instructions.'));
    } catch (e) { await complete(newId); throw e; }
  }
  const filled = input.guardians.filter(Boolean);
  const guardianError = filled.length ? guardiansIssue(filled, wallet) : null;
  const assetError = assetIssue(input.asset);
  useEffect(() => {
    if (!input.asset || assetIssue(input.asset)) return;
    let live = true;
    assetInfo(input.asset).then(meta => { if (live) setToken(meta); }, () => { if (live) setToken(null); });
    return () => { live = false; };
  }, [input.asset]);
  const quorumError = quorumIssue(input.threshold, input.guardians.length);
  const periodError = periodsIssue([input.inactivity, input.grace, input.challenge]);
  if (created) return <section className="section"><h2>{L('Seu plano já foi criado.', 'Your plan has already been created.')}</h2><p>{L(`Plano nº ${created}. Confira o saldo e retome o depósito pelo painel. Não é preciso criar outro plano.`, `Plan no. ${created}. Check the balance and resume the deposit from the panel. There is no need to create another plan.`)}</p><button disabled={disabled} onClick={() => void complete(created)}>{L('Abrir o plano nº', 'Open plan no.')} {created}</button><button className="text-button" disabled={disabled} onClick={() => { localStorage.removeItem('colofon:created-plan'); setCreated(''); }}>{L('Já conferi este plano; criar outro', 'I have checked this plan; create another')}</button></section>;
  return <form className="create-form" onSubmit={e => { e.preventDefault(); void run(submit); }}>
    <div className="create-toolbar">
      <button type="button" className="text-button" disabled={disabled} onClick={() => history.back()}>{L('← Voltar', '← Back')}</button>
      <DashboardGuide view="criar"/>
    </div>
    <p className="notice">{L('Para criar um plano com lista privada de herdeiros, use a linha de comando.', 'To create a plan with a private heir list, use the command line.')} <a href="https://github.com/ThaisFReis/colofon/blob/d7b4b7b/scripts/e2e-zk.sh#L39-L48" target="_blank" rel="noreferrer">{L('Ver os comandos da demonstração na testnet ↗', 'View the testnet demo commands ↗')}</a></p>
    <details className="guide-card"><summary><GuideIcon/><strong>{L('Antes de criar, saiba', 'Before you create, know')}</strong></summary><ul><li>{L('O plano não substitui testamento nem inventário; consulte um advogado.', 'The plan does not replace a will or probate; talk to a lawyer.')} <a href={siteUrl().replace(/index\.html$/, '') + (lang() === 'pt' ? 'sucessao.html' : 'succession.html')} target="_blank" rel="noreferrer">{L('Guia jurídico ↗ (abre em outra aba)', 'Legal guide ↗ (opens in a new tab)')}</a></li><li>{L('Os guardiões e as confirmações são públicos na rede; a lista de herdeiros do modo privado não é.', 'Guardians and confirmations are public on the network; the private-mode heir list is not.')}</li><li>{L('Evite nomear como guardião quem também é herdeiro: ele confirmaria o falecimento de quem lhe deixa algo.', 'Avoid naming as a guardian someone who is also an heir: they would be confirming the death of the person leaving them something.')}</li><li>{L('Se você perder o acesso à carteira, não há como recuperá-la por aqui: guarde a frase de recuperação em segurança, fora do computador.', 'If you lose access to your wallet there is no way to recover it here: keep the recovery phrase safe, offline.')}</li><li>{L('O prazo do sinal de vida cobre também o risco de você ficar incapaz de dá-lo: escolha um período em que um guardião possa agir sem esperar demais.', 'The check-in period also covers the risk that you become unable to give it: choose a period that does not make your guardians wait too long.')}</li></ul></details>
    <details className="guide-card plan-conditions">
      <summary><GuideIcon kind="clock"/>{L('Quando o cofre pode ser liberado', 'When the vault can be released')}</summary>
      <dl>
        <div><dt>{L('Sem sinal de vida', 'Without a check-in')}</dt><dd>{input.inactivity || '—'} {L('dias', 'days')}</dd></div>
        <div><dt>{L('Prazo de espera', 'Grace period')}</dt><dd>{input.grace || '—'} {L('dias', 'days')}</dd></div>
        <div><dt>{L('Confirmações necessárias', 'Confirmations required')}</dt><dd>{input.threshold || '—'} {L('de', 'of')} {filled.length || input.guardians.length}</dd></div>
      </dl>
      <p>{L('Após o período sem sinal de vida, começa a espera. O cofre pode ser liberado quando a espera termina e os guardiões atingem o número de confirmações.', 'The grace period starts after the period without a check-in. The vault can be released once the grace period ends and enough guardians have confirmed.')}</p>
    </details>
    <div className="create-setup">
    <fieldset disabled={disabled}><legend>{L('01 · O que você quer guardar?', '01 · What would you like to save?')}</legend><fieldset className="asset-choice"><legend>{L('Moeda do depósito', 'Deposit currency')}</legend><label className="check"><input type="radio" name="asset-kind" checked={!otherAsset} onChange={() => { setOtherAsset(false); change('asset', Asset.native().contractId(Networks.TESTNET)); }}/>{L('XLM de teste (padrão, sem valor real)', 'Test XLM (default, no real value)')}</label><label className="check"><input type="radio" name="asset-kind" checked={otherAsset} onChange={() => { setOtherAsset(true); change('asset', ''); }}/>{L('Outra moeda de teste', 'Another test currency')}</label></fieldset>{otherAsset && <><p>{L('Informe o endereço do contrato do ativo (começa com C). Ao informar um endereço válido, mostramos o nome do ativo; o saldo é conferido ao revisar.', 'Enter the asset contract address (it starts with C). With a valid address we show the asset name; your balance is checked on review.')}</p><label htmlFor="asset">{L('Endereço da moeda na rede de testes', 'Currency address on the test network')}</label><input id="asset" className="identifier" value={input.asset} onChange={e => change('asset', e.target.value.trim())} required placeholder={L('Cole o endereço que começa com C', 'Paste the address starting with C')} aria-invalid={!!assetError} aria-describedby={assetError ? 'asset-error' : undefined}/>{assetError && <p id="asset-error" role="alert" className="field-error">{assetError}</p>}</>}{!otherAsset && <p>{L('XLM é a moeda usada neste teste. Para experimentar, procure na sua carteira a opção de adicionar saldo de teste gratuitamente.', 'XLM is the currency used in this test. To try it out, look in your wallet for the option to add free test funds.')}</p>}<label htmlFor="amount">{L('Valor do depósito', 'Deposit amount')}</label><input id="amount" inputMode="decimal" value={input.value} onChange={e => change('value', e.target.value)} required placeholder={L('1000,00', '1000.00')}/>{token && <p>{L('Ativo:', 'Asset:')} <strong>{token.symbol}</strong>{token.classic && <> · {L('emissor', 'issuer')} <span className="identifier">{token.classic.issuer}</span>. {L('Qualquer pessoa pode emitir um ativo com o mesmo nome: confira o emissor.', 'Anyone can issue an asset with the same name: check the issuer.')}</>}</p>}{balance !== null && token && <p>{L('Saldo disponível:', 'Available balance:')} {money(balance, token.decimals)} {token.symbol}</p>}{needsTrust && token?.classic && <div className="notice"><p>{L('Sua carteira ainda não aceita este ativo. Confira o emissor acima antes de permitir o recebimento.', 'Your wallet does not accept this asset yet. Check the issuer above before allowing it.')}</p><button type="button" disabled={!wallet} onClick={() => void run(async () => { await addTrustline(wallet, token.classic!.code, token.classic!.issuer, progress); setNeedsTrust(false); progress(L('Recebimento autorizado. A carteira ainda precisa ter saldo do ativo antes do depósito.', 'Trustline created. The wallet still needs a balance of the asset before the deposit.')); })}>{L('Permitir receber esta moeda', 'Allow this currency')}</button></div>}</fieldset>
    <fieldset disabled={disabled}><legend>{L('02 · Para onde vai o valor?', '02 · Where should the money go?')}</legend><label className="check"><input type="radio" name="destination" checked={input.mode === 'Designated'} onChange={() => change('mode', 'Designated')}/>{L('Conta do espólio, escolhida após o falecimento', 'Estate account, designated after death')}</label><label className="check"><input type="radio" name="destination" checked={input.mode === 'Trust'} onChange={() => change('mode', 'Trust')}/>{L('Conta fixa, por exemplo de um trust (só se um advogado indicar)', 'Fixed account, for example a trust (only if a lawyer advises it)')}</label>{input.mode === 'Trust' && <><label htmlFor="trust">{L('Endereço público da conta que receberá o valor', 'Public address of the receiving account')}</label><input id="trust" placeholder={L('Cole o endereço público da conta', 'Paste the public account address')} value={input.trust} onChange={e => change('trust', e.target.value.trim())} required/></>}<p>{L('A divisão privada entre herdeiros ainda não pode ser criada por este app; por enquanto, só pela linha de comando.', 'Private division among heirs cannot be created in this app yet; for now, only from the command line.')}</p></fieldset>
    </div>
    <fieldset disabled={disabled}><legend>{L('03 · Pessoas de confiança', '03 · Trusted people')}</legend><p>{L('Cada guardião é alguém que você escolhe para confirmar um falecimento. Peça a cada pessoa o endereço público da carteira dela e cole abaixo.', 'A guardian is someone you choose to confirm a death. Ask each person for their public wallet address and paste it below.')}</p>{input.guardians.map((g, i) => <div className="guardian-field" key={i}><label htmlFor={'guardian-' + i}>{L('Guardião', 'Guardian')} {i + 1}</label><div className="inline"><input id={'guardian-' + i} className="identifier" required value={g} placeholder={L('Cole o endereço público desta pessoa', 'Paste this person’s public address')} onChange={e => change('guardians', input.guardians.map((v, n) => n === i ? e.target.value.trim() : v))}/>{input.guardians.length > 1 && <button type="button" className="secondary" aria-label={L('Remover guardião ', 'Remove guardian ') + (i + 1)} onClick={() => change('guardians', input.guardians.filter((_, n) => n !== i))}>{L('Remover', 'Remove')}</button>}</div></div>)}<button type="button" className="secondary" disabled={input.guardians.length >= 10} onClick={() => change('guardians', [...input.guardians, ''])}>{L('Adicionar guardião', 'Add guardian')}</button><label htmlFor="threshold">{L('Quantas pessoas precisam confirmar?', 'How many people must confirm?')}</label><input id="threshold" aria-describedby="guardian-tip" type="number" min="1" max={input.guardians.length} placeholder={L('Ex.: 2', 'e.g. 2')} value={input.threshold || ''} onChange={e => change('threshold', Number(e.target.value))} required/>
      <details className="guide-card guardian-tip">
        <summary id="guardian-tip"><GuideIcon/>{L('Como escolher o número de confirmações', 'How to choose the number of confirmations')}</summary>
        <div>
          <strong>{L('Sugerimos 3 guardiões e 2 confirmações.', 'We suggest 3 guardians and 2 confirmations.')}</strong>
          <p>{input.threshold === 1
            ? L('Com uma confirmação, uma única pessoa pode confirmar o falecimento.', 'With one confirmation required, one person can confirm the death alone.')
            : L('Assim, se uma pessoa estiver indisponível, as outras duas ainda podem confirmar juntas.', 'That way, if one person is unavailable, the other two can still confirm together.')}</p>
        </div>
      </details>
      <p>{L('Os guardiões não movimentam os ativos.', 'Guardians cannot move the assets.')}</p>
      {[guardianError, quorumError].map(e => e && <p key={e} className="notice error" role="alert">{e}</p>)}
    </fieldset>
    <fieldset disabled={disabled}><legend>{L('04 · Prazos em dias', '04 · Periods in days')}</legend><div className="periods">{([['inactivity', L('Sinal de vida a cada', 'Check-in every')], ['grace', L('Prazo de espera', 'Grace period')], ['challenge', L('Prazo para contestar a conta escolhida', 'Time to challenge the chosen account')]] as const).map(([key, label]) => <div key={key}><label htmlFor={key}>{label}</label><div className="with-unit"><input id={key} type="number" min="1" max="3650" placeholder={String({ inactivity: 90, grace: 30, challenge: 14 }[key])} value={input[key] || ''} onChange={e => change(key, Number(e.target.value))} required/><span>{L('dias', 'days')}</span></div>{key === 'inactivity' && <div className="presets" role="group" aria-label={L('Atalhos', 'Shortcuts')}>{([[30, L('Todo mês', 'Monthly')], [90, L('A cada 3 meses', 'Every 3 months')], [180, L('A cada 6 meses', 'Every 6 months')], [365, L('Todo ano', 'Yearly')]] as const).map(([d, t]) => <button type="button" key={d} className="secondary" aria-pressed={input.inactivity === d} onClick={() => change('inactivity', d)}>{input.inactivity === d ? '✓ ' : ''}{t}</button>)}</div>}</div>)}</div>{periodError && <p className="notice error" role="alert">{periodError}</p>}</fieldset>
    <section className="review"><p className="eyebrow">{L('Revisar e assinar', 'Review and sign')}</p><h2>{L('Seu plano, em palavras.', 'Your plan, in words.')}</h2>{assetError || quorumError || periodError ? <p>{L('Corrija os campos marcados acima para ver o resumo.', 'Fix the fields marked above to see the summary.')}</p> : <p>{L(`Se você ficar ${input.inactivity} dias sem dar o sinal de vida, pode ser aberto um prazo de espera de ${input.grace} dias. Depois desse prazo, com ${input.threshold} de ${input.guardians.length} guardiões confirmando o falecimento, o cofre será liberado`, `If you go ${input.inactivity} days without checking in, a ${input.grace}-day grace period can be started. After it, with ${input.threshold} of ${input.guardians.length} guardians confirming the death, the vault is released`)} {input.mode === 'Trust' ? L('para a conta fixa escolhida.', 'to the chosen fixed account.') : L(`para o espólio que os guardiões designarem, após ${input.challenge} dias de contestação.`, `to the estate the guardians designate, after a ${input.challenge}-day challenge period.`)}</p>}{token && <p>{L('Depósito em', 'Deposit in')} <strong>{token.symbol}</strong>{token.classic && <> {L('do emissor', 'from issuer')} <span className="identifier">{token.classic.issuer}</span></>}.</p>}<p>{L('Serão duas assinaturas: criar o plano e depositar. A carteira mostra a taxa antes de cada assinatura. Se o depósito falhar, seu plano continuará existindo sem esse depósito, e até o depósito ele está vazio e não protege nada.', 'There are two signatures: create the plan and deposit. Your wallet shows the fee before each one. If the deposit fails, your plan still exists without that deposit.')}</p><button disabled={disabled || !wallet}>{!wallet ? L('Conecte a carteira para continuar', 'Connect a wallet to continue') : review ? L('Criar plano e depositar', 'Create plan and deposit') : L('Conferir dados do plano', 'Check plan details')}</button></section>
  </form>;
}
type EventRow = { id: string; ledger: number; name: string; tx_hash?: string; closed_at?: string; data: unknown };
function History({ id }: { id: string }) {
  const [round, setRound] = useState(0);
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
  }, [id, round]);
  const names: Record<string, string> = { plan_created: L('Plano criado', 'Plan created'), deposited: L('Depósito no cofre', 'Deposit into the vault'), withdrawn: L('Saque do cofre', 'Withdrawal from the vault'), checked_in: L('Sinal de vida registrado', 'Check-in made'), grace_started: L('Prazo de espera aberto', 'Grace period started'), death_confirmed: L('Falecimento confirmado por guardião', 'Death confirmed by a guardian'), executed: L('Plano liberado', 'Plan executed'), released: L('Cofre liberado', 'Vault released'), estate_proposed: L('Conta do espólio proposta', 'Estate account proposed'), estate_approved: L('Proposta aprovada por guardião', 'Proposal approved by a guardian'), estate_contested: L('Proposta contestada', 'Proposal challenged'), claimed_estate: L('Pagamento ao espólio', 'Payment to the estate'), claimed_zk: L('Parte recebida', 'Share claimed'), swept: L('Restante enviado ao espólio', 'Rest sent to the estate'), revoked: L('Plano encerrado', 'Plan closed'), plan_updated: L('Plano atualizado', 'Plan updated') };
  return <section className="section history"><p className="eyebrow">{L('Registros da rede', 'Network records')}</p><h2>{L('O caminho até aqui.', 'The road so far.')}</h2>{failed ? <p className="notice">{L('O histórico não carregou agora. O estado do plano, acima, foi lido direto da rede e está correto. Tente consultar o histórico de novo em alguns minutos.', 'The history did not load right now. The plan state above was read straight from the network and is correct. Try the history again in a few minutes.')} <button className="secondary" onClick={() => setRound(r => r + 1)}>{L('Tentar de novo', 'Try again')}</button></p> : events === null ? <p role="status">{L('Consultando o histórico…', 'Loading the history…')}</p> : !events.length ? <p>{L('Nenhum evento foi encontrado pelo indexador. Isso não significa que o plano não tenha histórico na rede.', 'The indexer found no events. That does not mean the plan has no history on the network.')}</p> : <ol>{events.map(e => <li key={e.id}><span className="event-date">{e.closed_at ? new Date(e.closed_at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' }) : `Ledger ${e.ledger}`}</span><div><h3>{names[e.name] || L('Evento do contrato', 'Contract event')}</h3>{e.tx_hash && /^[a-f\d]{64}$/i.test(e.tx_hash) ? <Tx hash={e.tx_hash}/> : <a href={`https://stellar.expert/explorer/testnet/ledger/${e.ledger}`} target="_blank" rel="noreferrer">{L('Ver registro na rede', 'View network record')} {e.ledger} ↗</a>}</div></li>)}</ol>}<p className="privacy">{L('O histórico depende da cobertura do indexador e pode estar incompleto.', 'The history depends on the indexer\'s coverage and may be incomplete.')}</p></section>;
}
export { ReviewPanel, VaultManage, EditPlan, ClosePlan, OwnerLinks, App, PlanSummary, Owner, Guardian, Estate, Receive, Heir, Create, Account, setLang };
if (typeof document !== 'undefined') {
  let saved: string | null = null;
  try { saved = localStorage.getItem(LANG_KEY); } catch { /* Storage can be blocked; fall back to the browser. */ }
  setLang(detectLang(location.search, saved, navigator.language));
  createRoot(document.getElementById('root')!).render(<App/>);
}
