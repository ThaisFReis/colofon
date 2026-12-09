// Sponsored claim: the keeper submits `vault.claim_zk` and pays the fee, so an heir needs no wallet signature
// and no XLM for fees. Safe because the proof binds the recipient: whoever submits it can only pay the account
// it was made for. The keeper sees the proof and the recipient, never the secret (keeper/README.md).
import type { HeirProof } from './claim.ts';
import { KEEPER_API } from './notices.ts';
import { AppError, L } from './i18n.ts';

/** A sponsored claim cost 877,598 stroops on testnet (docs/nido-integration.md); leave some margin. */
export const SPONSOR_ESTIMATE_STROOPS = 1_000_000n;

type Fetch = typeof fetch;
const hex = (b: Uint8Array) => Array.from(b, n => n.toString(16).padStart(2, '0')).join('');

/** True when the keeper has the route on and enough budget left today for one more claim. */
export async function sponsorAvailable(fetchFn: Fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchFn(`${KEEPER_API}/sponsor`);
    if (!res.ok) return false;
    const s = await res.json() as { enabled?: boolean; remaining_stroops?: string };
    return s.enabled === true && /^\d{1,30}$/.test(s.remaining_stroops ?? '') && BigInt(s.remaining_stroops!) >= SPONSOR_ESTIMATE_STROOPS;
  } catch { return false; }
}

/** The body the keeper expects (keeper/README.md, "Sponsored heir claims"). */
export function sponsorBody(recipient: string, proof: HeirProof) {
  return { recipient, bps: proof.bps, nullifier: proof.nullifier.toString(), proof: { a: hex(proof.a), b: hex(proof.b), c: hex(proof.c) } };
}

const reasons: Record<number, () => string> = {
  409: () => L('Esta parte já foi recebida, ou o recebimento não está aberto.', 'This share was already claimed, or claims are not open.'),
  422: () => L('O cofre recusou a prova. Confira se o kit é o original.', 'The vault rejected the proof. Make sure the kit is the original.'),
  429: () => L('O envio sem taxa atingiu o limite por agora. Tente de novo mais tarde ou assine com a sua carteira. A sua parte não se perde.', 'Fee-free sending hit its limit for now. Try again later or sign with your wallet. Your share is not lost.'),
  502: () => L('A rede falhou e nada foi cobrado nem enviado. Tente de novo em alguns instantes.', 'The network failed and nothing was charged or sent. Try again in a moment.'),
  503: () => L('O envio sem taxa está desligado. Assine com a sua carteira.', 'Fee-free sending is off. Sign with your wallet.'),
};

/** Asks the keeper to submit the claim. Throws an AppError in plain language; returns the transaction hash. */
export async function sponsoredClaim(planId: string, recipient: string, proof: HeirProof, fetchFn: Fetch = fetch): Promise<{ hash: string; fee: bigint }> {
  let res: Response;
  try {
    res = await fetchFn(`${KEEPER_API}/plans/${planId}/claim-zk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sponsorBody(recipient, proof)) });
  } catch { throw new AppError(L('Não consegui falar com o serviço de envio. Nada foi enviado. Tente de novo ou assine com a sua carteira.', 'Could not reach the sending service. Nothing was sent. Try again or sign with your wallet.')); }
  const body = await res.json().catch(() => null) as { tx_hash?: string; fee?: string } | null;
  if (!res.ok) throw new AppError((reasons[res.status] ?? (() => L('O envio sem taxa não funcionou. Assine com a sua carteira.', 'Fee-free sending did not work. Sign with your wallet.')))());
  if (!body?.tx_hash || !/^[0-9a-f]{64}$/i.test(body.tx_hash)) throw new AppError(L('A resposta do serviço de envio não foi reconhecida. Confira o saldo da conta antes de tentar de novo.', 'The sending service gave an unrecognised answer. Check the account balance before trying again.'));
  return { hash: body.tx_hash, fee: /^\d{1,30}$/.test(body.fee ?? '') ? BigInt(body.fee!) : 0n };
}
