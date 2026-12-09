import { useState } from 'react';
import { signText } from './wallet.ts';
import { Networks } from '@stellar/stellar-sdk';
import { L } from './i18n.ts';
import { contactMessage, keeperPost, validEmail } from './notices.ts';

/** Owner or guardian: choose the e-mail for notices, proving the wallet (signature) and the mailbox (code). */
export function NoticeContact({ planId, wallet, role }: { planId: string; wallet: string; role: 'owner' | 'guardian' }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'form' | 'code' | 'done'>('form');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const send = async () => {
    setError('');
    if (!validEmail(email)) return setError(L('E-mail inválido.', 'Invalid e-mail.'));
    setBusy(true);
    try {
      const signedAt = Math.floor(Date.now() / 1000);
      const signature = await signText(contactMessage(planId, wallet, email, signedAt), wallet, Networks.TESTNET).catch(() => { throw new Error(L('Assinatura cancelada.', 'Signature cancelled.')); });
      await keeperPost(`/plans/${planId}/contact`, { address: wallet, email, signed_at: signedAt, signature });
      setStep('code');
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const confirm = async () => {
    setError(''); setBusy(true);
    try { await keeperPost(`/plans/${planId}/contact/confirm`, { address: wallet, code }); setStep('done'); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return <section className="section notice-contact">
    <p className="eyebrow">{L('Avisos por e-mail', 'E-mail notices')}</p>
    <h2>{role === 'owner' ? L('Onde avisar você.', 'Where to warn you.') : L('Onde avisar o guardião.', 'Where to warn the guardian.')}</h2>
    <p>{L('Se alguém comunicar o falecimento do titular, este e-mail recebe o aviso. O endereço fica guardado só no serviço de avisos do Colofon, nunca na rede nem nesta página. A assinatura prova que a carteira é sua; o código prova que a caixa de e-mail é sua.', 'If someone reports the owner\'s death, this e-mail gets the notice. The address is kept only by the Colofon notice service, never on the network or on this page. The signature proves the wallet is yours; the code proves the mailbox is yours.')}</p>
    <p className="privacy">{L('Funciona com qualquer carteira Stellar que assine mensagens. Varial, xBull, Albedo, LOBSTR, Hana e outras.', 'Works with any Stellar wallet that signs messages. Varial, xBull, Albedo, LOBSTR, Hana and others.')}</p>
    {step === 'form' && <><label htmlFor="notice-email">E-mail</label><input id="notice-email" placeholder={L("nome@exemplo.com", "name@example.com")} type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} disabled={busy}/><button disabled={busy || !wallet || !email} onClick={() => void send()}>{L('Assinar e receber o código', 'Sign and get the code')}</button></>}
    {step === 'code' && <><label htmlFor="notice-code">{L('Código enviado ao e-mail', 'Code sent to the e-mail')}</label><input id="notice-code" placeholder={L("6 dígitos", "6 digits")} inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} disabled={busy}/><button disabled={busy || code.length !== 6} onClick={() => void confirm()}>{L('Confirmar e-mail', 'Confirm e-mail')}</button></>}
    {step === 'done' && <p role="status">{L('✓ E-mail confirmado. Você será avisado.', '✓ E-mail confirmed. You will be notified.')}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

/** Anyone: report a death. It only sends e-mail; it changes nothing on the network. */
export function ReportDeath({ planId }: { planId: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  return <section className="section report-death">
    <p className="eyebrow">{L('Comunicar falecimento', 'Report a death')}</p>
    <h2>{L('Avisar o titular e os guardiões.', 'Warn the owner and the guardians.')}</h2>
    <p>{L('Isso não confirma nada nem libera ativos: só envia um e-mail a quem cadastrou um contato. Se o titular estiver vivo, o sinal de vida (check-in) cancela tudo.', 'This confirms nothing and releases no assets: it only e-mails those who registered a contact. If the owner is alive, a check-in cancels everything.')}</p>
    <button disabled={state !== 'idle'} onClick={() => { setState('sending'); setError(''); keeperPost(`/plans/${planId}/report-death`).then(() => setState('sent'), e => { setError(e instanceof Error ? e.message : String(e)); setState('idle'); }); }}>{state === 'sent' ? L('Aviso enviado', 'Notice sent') : L('Comunicar o falecimento', 'Report the death')}</button>
    {error && <p role="alert">{error}</p>}
  </section>;
}
