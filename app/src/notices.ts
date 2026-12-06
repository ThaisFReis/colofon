import { L } from './i18n.ts';
// Notice e-mail: the same signed text as keeper/src/notices.ts.
export const KEEPER_API = (import.meta.env?.VITE_KEEPER_API as string | undefined) || '/api';

export function contactMessage(planId: number | string, address: string, email: string, signedAt: number): string {
  return `Colofon notices v1\nplan: ${planId}\naddress: ${address}\nemail: ${email}\nsigned_at: ${signedAt}`;
}

export const validEmail = (s: string) => s.length <= 254 && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(s);

/** Turns the keeper's JSON error into one line; falls back to the status. */
export async function keeperPost(path: string, body?: unknown): Promise<void> {
  const res = await fetch(`${KEEPER_API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  if (!res.ok) {
    const said = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
    if (res.status >= 500 || res.status === 404 && !said) throw new Error(L('O serviço de avisos está indisponível agora. Nada foi enviado nem alterado. Tente de novo em alguns minutos.', 'The notice service is unavailable right now. Nothing was sent or changed. Try again in a few minutes.'));
    throw new Error(said || `HTTP ${res.status}`);
  }
}
