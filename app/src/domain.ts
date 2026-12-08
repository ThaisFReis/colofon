import { AppError, L, lang, locale } from './i18n.ts';
export type Config = { asset: string; destination: [string, ...unknown[]]; guardians: string[]; threshold: number; inactivity_secs: bigint; grace_secs: bigint; challenge_secs: bigint; claim_window_secs: bigint };
export type Plan = { owner: string; config: Config };
export type Status = { state: number; last_check_in: bigint; grace_started: bigint; confirmations: string[] };
export type Vault = { balance: bigint; frozen: bigint; paid: bigint; released: boolean; released_at: bigint; swept: boolean };
export type Proposal = { account: string; doc_hash: Uint8Array; approvals: string[]; ready_at: bigint };
export type Snapshot = { id: string; plan: Plan; status: Status; vault: Vault; proposal: Proposal | null; estate: [string, Uint8Array] | null; asset: { symbol: string; decimals: number; classic?: { code: string; issuer: string } | null }; at: number };
export type BindingPlan = { owner: string; config: Omit<Config, 'destination'> & { destination: { tag: string; values?: readonly unknown[] } } };
/** The generated bindings describe a Rust enum as `{ tag, values }`; the app uses `[tag, ...values]`. */
export function toPlan({ owner, config }: BindingPlan): Plan {
  return { owner, config: { ...config, destination: [config.destination.tag, ...(config.destination.values ?? [])] } };
}
export const stateName = (state: number) => [L('Ativo', 'Active'), L('Prazo de espera', 'Grace period'), L('Liberado', 'Executed'), L('Encerrado', 'Closed')][state];
/** A classic asset's contract reports `name()` as `CODE:ISSUER`; other tokens do not. */
export function classicAsset(name: string): { code: string; issuer: string } | null {
  // The issuer of a classic asset is always a classic account, so this stays G-only on purpose.
  const m = /^([A-Za-z0-9]{1,12}):(G[A-Z2-7]{55})$/.exec(name);
  return m ? { code: m[1], issuer: m[2] } : null;
}
export function planId(value: string): bigint {
  if (!/^[1-9]\d*$/.test(value) || BigInt(value) > 18446744073709551615n) throw new AppError(L('Informe um número de plano válido.', 'Enter a valid plan number.'));
  return BigInt(value);
}
export function amount(value: string, decimals: number): bigint {
  // A comma is the decimal mark in Portuguese only: in English "1,000" must not become 1.
  // In Portuguese "1.000" means a thousand: refuse it instead of reading it as 1.
  const thousands = lang() === 'pt' && /^[1-9]\d{0,2}(\.\d{3})+$/.test(value.trim());
  const normalized = thousands ? '' : lang() === 'pt' ? value.trim().replace(',', '.') : value.trim();
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18 || !/^\d+(\.\d+)?$/.test(normalized)) throw new AppError(L('Informe um valor positivo, sem separador de milhar.', 'Enter a positive amount, without a thousands separator.'));
  const [whole, fraction = ''] = normalized.split('.');
  if (fraction.length > decimals) throw new AppError(L(`Use no máximo ${decimals} casas decimais.`, `Use at most ${decimals} decimal places.`));
  const result = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
  if (result <= 0n || result > (1n << 127n) - 1n) throw new AppError(L('Valor fora do limite permitido.', 'Amount outside the allowed range.'));
  return result;
}
export function money(value: bigint, decimals: number) {
  const scale = 10n ** BigInt(decimals);
  const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${(value / scale).toLocaleString(locale())}${fraction ? L(',', '.') + fraction : ''}`;
}
export const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
export const short = (s: string) => s.length > 20 ? `${s.slice(0, 7)}…${s.slice(-6)}` : s;
export const date = (s: bigint | number) => new Date(Number(s) * 1000).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
export function paid(s: Snapshot) { return s.vault.released && s.vault.frozen > 0n && (s.vault.paid >= s.vault.frozen || s.vault.swept); }
export function nextStep(s: Snapshot, now = Math.floor(Date.now() / 1000)): string {
  const { status: t, plan: { config: c }, vault: v, proposal: p } = s;
  if (t.state === 3) return L('Plano encerrado. O titular pode sacar o saldo que não foi liberado.', 'Plan closed. The owner can withdraw the balance that was not released.');
  if (paid(s)) return L('O pagamento deste plano foi concluído. Consulte os registros da rede.', 'This plan has been paid out. See the network records.');
  if (t.state === 0) {
    const end = t.last_check_in + c.inactivity_secs;
    return Number(end) > now ? L(`Próximo sinal de vida até ${date(end)}.`, `Next check-in due by ${date(end)}.`) : L('O prazo do sinal de vida passou. O prazo de espera pode ser aberto; o titular ainda pode dar o sinal de vida.', 'The check-in deadline has passed. The grace period can be started; the owner can still check in.');
  }
  if (t.state === 1) {
    const missing = Math.max(0, c.threshold - t.confirmations.filter(g => c.guardians.includes(g)).length);
    const end = t.grace_started + c.grace_secs;
    const until = Number(end) > now ? L(`O prazo de espera termina em ${date(end)}.`, `Grace period ends on ${date(end)}.`) : L('O prazo de espera terminou.', 'The grace period has ended.');
    const quorum = !missing ? L('Quórum atingido.', 'Quorum reached.') : L(`Faltam ${missing} confirmações de guardiões.`, `${missing} guardian ${missing === 1 ? 'confirmation' : 'confirmations'} still needed.`);
    return `${until} ${quorum} ${L('O titular pode dar o sinal de vida antes da liberação.', 'The owner can check in before execution.')}`;
  }
  if (t.state !== 2) return L('Estado não reconhecido. Atualize a consulta antes de continuar.', 'Unrecognized state. Refresh before continuing.');
  if (c.destination[0] === 'Heirs') {
    const end = v.released_at + c.claim_window_secs;
    const rest = s.estate ? '' : p?.ready_at ? L(' A conta do espólio ainda está no prazo de contestação.', ' The estate account is still within the challenge period.')
      : L(' Os guardiões ainda precisam designar a conta que recebe o que sobrar.', ' The guardians still need to designate the account that receives what is left.');
    return Number(end) > now ? L(`Os herdeiros podem receber suas partes. O restante só pode seguir ao espólio depois de ${date(end)}.${rest}`, `Heirs can claim their shares. The rest can only go to the estate after ${date(end)}.${rest}`)
      : L(`A janela dos herdeiros terminou em ${date(end)}. Quem não recebeu ainda pode fazê-lo enquanto o restante não for enviado ao espólio.${rest}`, `The heirs' window ended on ${date(end)}. Anyone who has not claimed can still do so until the rest is sent to the estate.${rest}`);
  }
  if (c.destination[0] === 'Trust') return L('O cofre paga à conta de trust registrada no plano.', 'The vault pays the trust account registered in the plan.');
  if (s.estate) return L('A conta do espólio está designada. O recebimento pode ser solicitado.', 'The estate account is designated. Payment can be requested.');
  if (!p) return L('Os guardiões precisam propor e aprovar a conta do espólio.', 'The guardians need to propose and approve the estate account.');
  if (!p.ready_at) return L(`Proposta em análise: ${p.approvals.length} de ${c.threshold} aprovações.`, `Proposal under review: ${p.approvals.length} of ${c.threshold} approvals.`);
  return L(`Prazo de contestação: ${date(p.ready_at)}. Atualize a consulta ao fim do prazo.`, `Challenge period: ${date(p.ready_at)}. Refresh when it ends.`);
}
/** Why the unclaimed rest cannot be sent to the estate yet, or null when it can. */
export function sweepBlock(s: Snapshot, now = Math.floor(Date.now() / 1000)): string | null {
  const { vault: v, plan: { config: c } } = s;
  if (s.status.state !== 2 || !v.released) return L('O plano ainda não foi liberado.', 'The plan has not been executed yet.');
  if (v.swept) return L('O restante já foi enviado ao espólio.', 'The rest has already been sent to the estate.');
  if (v.frozen - v.paid <= 0n) return L('Todas as partes já foram recebidas.', 'All shares have already been claimed.');
  const end = v.released_at + c.claim_window_secs;
  if (Number(end) > now) return L(`A janela dos herdeiros está aberta até ${date(end)}.`, `The heirs' window is open until ${date(end)}.`);
  if (!s.estate) return L('Falta os guardiões designarem a conta do espólio, e o prazo de contestação passar.', 'The guardians still need to designate the estate account, and the challenge period must pass.');
  return null;
}
export const errors: Record<number, [pt: string, en: string]> = {
  13: ['Falta a autorização para receber este ativo (trustline). No depósito, é a sua carteira que precisa aceitá-lo; no recebimento, é a conta de destino.', 'The trustline for this asset is missing. For a deposit, your wallet must accept it; for a payment, the destination account must.'],
  104: ['O valor precisa ser positivo.', 'The amount must be positive.'],
  105: ['O saldo do cofre é insuficiente.', 'The vault balance is too low.'],
  106: ['O cofre já foi liberado.', 'The vault has already been released.'],
  107: ['O plano ainda não foi liberado.', 'The plan has not been executed yet.'],
  108: ['A parte informada na prova é inválida.', 'The share stated in the proof is invalid.'],
  109: ['Esta parte já foi recebida.', 'This share has already been claimed.'],
  110: ['A prova não é válida para este plano e esta conta. Gere a prova novamente.', 'The proof is not valid for this plan and account. Generate it again.'],
  111: ['O saldo que resta no cofre não cobre esta parte.', 'What is left in the vault does not cover this share.'],
  112: ['A prova tem um identificador fora do formato aceito.', 'The proof has an identifier in an unsupported format.'],
  113: ['Este plano não tem partes privadas.', 'This plan has no private shares.'],
  119: ['Este plano não tem partes privadas.', 'This plan has no private shares.'],
  115: ['Não há saldo a receber.', 'There is no balance to receive.'],
  116: ['O espólio ainda não está designado ou está no prazo de contestação.', 'The estate is not designated yet or is still within the challenge period.'],
  117: ['O restante já foi enviado ao espólio. Não há mais partes a receber.', 'The rest has already been sent to the estate. There are no more shares to claim.'],
  118: ['O prazo dos herdeiros ainda está aberto.', 'The heirs\' window is still open.'],
  202: ['Este plano não existe nesta rede.', 'This plan does not exist on this network.'],
  206: ['Confira os guardiões: de 1 a 10, sem repetição e diferentes do titular.', 'Check the guardians: 1 to 10, no duplicates and none of them the owner.'],
  207: ['Confira o número de confirmações.', 'Check the number of confirmations.'],
  208: ['Os prazos precisam ser positivos.', 'Periods must be positive.'],
  209: ['O plano só pode ser editado enquanto estiver ativo.', 'The plan can only be edited while it is active.'],
  210: ['O ativo do plano não pode ser alterado.', 'The plan asset cannot be changed.'],
  302: ['Este plano não existe nesta rede.', 'This plan does not exist on this network.'],
  304: ['O estado do plano mudou. Atualize a consulta.', 'The plan state has changed. Refresh.'],
  305: ['Ainda não chegou a hora. Confira o prazo do plano.', 'It is not time yet. Check the plan deadline.'],
  306: ['Esta carteira não é guardiã deste plano.', 'This wallet is not a guardian of this plan.'],
  307: ['Você já confirmou.', 'You have already confirmed.'],
  308: ['Faltam confirmações de guardiões.', 'Guardian confirmations are still missing.'],
  309: ['Este plano tem destino fixo.', 'This plan has a fixed destination.'],
  310: ['Não há proposta de espólio.', 'There is no estate proposal.'],
  311: ['A designação já é definitiva.', 'The designation is already final.'],
  312: ['A proposta mudou. Confira novamente a conta e o documento.', 'The proposal has changed. Check the account and document again.'],
};
export function explain(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const code = raw.match(/(?:Error\(Contract, #|contract error: |#)(\d+)/i)?.[1];
  if (code && errors[Number(code)]) return L(...errors[Number(code)]);
  if (error instanceof AppError) return raw;
  if (/reject|denied|declin|cancel/i.test(raw)) return L('A assinatura foi cancelada. Nenhuma transação foi enviada.', 'The signature was cancelled. No transaction was sent.');
  if (/fetch|network|timeout|Failed to fetch/i.test(raw)) return L('Não foi possível consultar a rede. Tente novamente.', 'Could not reach the network. Try again.');
  return raw.length < 220 ? raw : L('Não foi possível concluir. Consulte os detalhes e atualize o plano.', 'Could not complete. See the details and refresh the plan.');
}
