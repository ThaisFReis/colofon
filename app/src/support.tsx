import { L } from './i18n.ts';

export function HelpLink() {
  return <a href="#tela=ajuda">{L('Preciso de ajuda', 'I need help')}</a>;
}

export function SupportChannels() {
  const destination = import.meta.env?.VITE_SUPPORT_URL?.trim();
  return <>
    {destination && /^(https:\/\/|mailto:)/i.test(destination) && <p>
      <a href={destination}>{L('Falar em particular com a equipe do Colofon', 'Contact the Colofon team privately')}</a>
    </p>}
    <p>{L('Para relatar um problema técnico, use o GitHub. O relato é público. Omita dados pessoais, chaves e frases de recuperação.', 'Use GitHub to report a technical issue. Reports are public. Leave out personal details, keys and recovery phrases.')}</p>
    <a href="https://github.com/ThaisFReis/heranca-stellar/issues/new" target="_blank" rel="noreferrer">{L('Relatar problema técnico no GitHub', 'Report a technical issue on GitHub')} ↗</a>
  </>;
}
