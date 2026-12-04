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
export const stateNames = ['Ativo', 'Carência', 'Executado', 'Encerrado'];
/** A classic asset's contract reports `name()` as `CODE:ISSUER`; other tokens do not. */
export function classicAsset(name: string): { code: string; issuer: string } | null {
  const m = /^([A-Za-z0-9]{1,12}):(G[A-Z2-7]{55})$/.exec(name);
  return m ? { code: m[1], issuer: m[2] } : null;
}
export function planId(value: string): bigint {
  if (!/^[1-9]\d*$/.test(value) || BigInt(value) > 18446744073709551615n) throw new Error('Informe um número de plano válido.');
  return BigInt(value);
}
export function amount(value: string, decimals: number): bigint {
  const normalized = value.trim().replace(',', '.');
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18 || !/^\d+(\.\d+)?$/.test(normalized)) throw new Error('Informe um valor positivo, sem separador de milhar.');
  const [whole, fraction = ''] = normalized.split('.');
  if (fraction.length > decimals) throw new Error(`Use no máximo ${decimals} casas decimais.`);
  const result = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
  if (result <= 0n || result > (1n << 127n) - 1n) throw new Error('Valor fora do limite permitido.');
  return result;
}
export function money(value: bigint, decimals: number) {
  const scale = 10n ** BigInt(decimals);
  const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${(value / scale).toLocaleString('pt-BR')}${fraction ? ',' + fraction : ''}`;
}
export const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
export const short = (s: string) => s.length > 20 ? `${s.slice(0, 7)}…${s.slice(-6)}` : s;
export const date = (s: bigint | number) => new Date(Number(s) * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
export function paid(s: Snapshot) { return s.vault.released && s.vault.frozen > 0n && (s.vault.paid >= s.vault.frozen || s.vault.swept); }
export function nextStep(s: Snapshot, now = Math.floor(Date.now() / 1000)): string {
  const { status: t, plan: { config: c }, vault: v, proposal: p } = s;
  if (t.state === 3) return 'Plano encerrado. O titular pode sacar o saldo que não foi liberado.';
  if (paid(s)) return 'O pagamento deste plano foi concluído. Consulte os registros da rede.';
  if (t.state === 0) {
    const end = t.last_check_in + c.inactivity_secs;
    return Number(end) > now ? `Próximo check-in até ${date(end)}.` : 'O prazo de check-in passou. A carência pode ser aberta; o titular ainda pode fazer check-in.';
  }
  if (t.state === 1) {
    const missing = Math.max(0, c.threshold - t.confirmations.filter(g => c.guardians.includes(g)).length);
    const end = t.grace_started + c.grace_secs;
    return `${Number(end) > now ? 'Carência termina em ' + date(end) + '.' : 'O prazo de carência terminou.'} ${missing ? `Faltam ${missing} confirmações de guardiões.` : 'Quórum atingido.'} O titular pode fazer check-in antes da execução.`;
  }
  if (t.state !== 2) return 'Estado não reconhecido. Atualize a consulta antes de continuar.';
  if (c.destination[0] === 'Heirs') {
    const end = v.released_at + c.claim_window_secs;
    const rest = s.estate ? '' : p?.ready_at ? ' A conta do espólio ainda está no prazo de contestação.'
      : ' Os guardiões ainda precisam designar a conta que recebe o que sobrar.';
    return Number(end) > now ? `Os herdeiros podem receber suas partes. O restante só pode seguir ao espólio depois de ${date(end)}.${rest}`
      : `A janela dos herdeiros terminou em ${date(end)}. Quem não recebeu ainda pode fazê-lo enquanto o restante não for enviado ao espólio.${rest}`;
  }
  if (c.destination[0] === 'Trust') return 'O cofre paga à conta de trust registrada no plano.';
  if (s.estate) return 'A conta do espólio está designada. O recebimento pode ser solicitado.';
  if (!p) return 'Os guardiões precisam propor e aprovar a conta do espólio.';
  if (!p.ready_at) return `Proposta em análise: ${p.approvals.length} de ${c.threshold} aprovações.`;
  return `Prazo de contestação: ${date(p.ready_at)}. Atualize a consulta ao fim do prazo.`;
}
/** Why the unclaimed rest cannot be sent to the estate yet, or null when it can. */
export function sweepBlock(s: Snapshot, now = Math.floor(Date.now() / 1000)): string | null {
  const { vault: v, plan: { config: c } } = s;
  if (s.status.state !== 2 || !v.released) return 'O plano ainda não foi executado.';
  if (v.swept) return 'O restante já foi enviado ao espólio.';
  if (v.frozen - v.paid <= 0n) return 'Todas as partes já foram recebidas.';
  const end = v.released_at + c.claim_window_secs;
  if (Number(end) > now) return `A janela dos herdeiros está aberta até ${date(end)}.`;
  if (!s.estate) return 'Falta os guardiões designarem a conta do espólio, e o prazo de contestação passar.';
  return null;
}
export const errors: Record<number, string> = {
  13: 'Falta a trustline deste ativo. No depósito, é a sua carteira que precisa aceitá-lo; no recebimento, é a conta de destino.',
  104: 'O valor precisa ser positivo.', 105: 'O saldo do cofre é insuficiente.', 106: 'O cofre já foi liberado.', 107: 'O plano ainda não foi executado.',
  108: 'A parte informada na prova é inválida.', 109: 'Esta parte já foi recebida.', 110: 'A prova não é válida para este plano e esta conta. Gere a prova novamente.', 111: 'O saldo que resta no cofre não cobre esta parte.', 112: 'A prova tem um identificador fora do formato aceito.', 113: 'Este plano não tem partes privadas.', 119: 'Este plano não tem partes privadas.',
  115: 'Não há saldo a receber.', 116: 'O espólio ainda não está designado ou está no prazo de contestação.', 117: 'O restante já foi enviado ao espólio. Não há mais partes a receber.', 118: 'O prazo dos herdeiros ainda está aberto.',
  202: 'Este plano não existe nesta rede.', 206: 'Confira os guardiões: de 1 a 10, sem repetição e diferentes do titular.', 207: 'Confira o número de confirmações.', 208: 'Os prazos precisam ser positivos.', 209: 'O plano só pode ser editado enquanto estiver ativo.',
  302: 'Este plano não existe nesta rede.', 304: 'O estado do plano mudou. Atualize a consulta.', 305: 'Ainda não chegou a hora. Confira o prazo do plano.', 306: 'Esta carteira não é guardiã deste plano.', 307: 'Você já confirmou.', 308: 'Faltam confirmações de guardiões.', 309: 'Este plano tem destino fixo.', 310: 'Não há proposta de espólio.', 311: 'A designação já é definitiva.', 312: 'A proposta mudou. Confira novamente a conta e o documento.'
};
export function explain(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const code = raw.match(/(?:Error\(Contract, #|contract error: |#)(\d+)/i)?.[1];
  if (code && errors[Number(code)]) return errors[Number(code)];
  if (/reject|denied|declin|cancel/i.test(raw)) return 'A assinatura foi cancelada. Nenhuma transação foi enviada.';
  if (/fetch|network|timeout|Failed to fetch/i.test(raw)) return 'Não foi possível consultar a rede. Tente novamente.';
  return raw.length < 220 ? raw : 'Não foi possível concluir. Consulte os detalhes e atualize o plano.';
}
