// Notice contacts: the owner and each guardian choose the e-mail where they are warned, proving with a wallet
// signature (SEP-53, any Stellar wallet that signs messages) that the address is theirs, and with a code sent to
// that e-mail that the mailbox is theirs. Anyone can report a death: it only sends e-mail and changes nothing
// on the network, and a living owner cancels everything with a check-in.
// E-mail addresses stay in the local database: they are never returned by the API and never logged.
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { ContractError, u64 } from "./chain.ts";
import type { Keeper, PlanConfig, PlanStatus } from "./keeper.ts";

export const SIGNATURE_WINDOW_SECS = 600;
export const CODE_TTL_SECS = 900;
export const MAX_CODE_TRIES = 5;
export const REPORTS_PER_HOUR = 20;

export class NoticeError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** The exact text a wallet signs; the web app builds the same one. */
export function contactMessage(planId: number, address: string, email: string, signedAt: number): string {
  return `Colofon notices v1\nplan: ${planId}\naddress: ${address}\nemail: ${email}\nsigned_at: ${signedAt}`;
}

export const validEmail = (s: unknown): s is string => typeof s === "string" && s.length <= 254 && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(s);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function verifySignature(address: string, message: string, signatureB64: string): boolean {
  try {
    return Keypair.fromPublicKey(address).verifyMessage(message, new Uint8Array(Buffer.from(signatureB64, "base64")));
  } catch { return false; }
}

export function codeMail(planId: number, code: string) {
  return { subject: `Colofon: confirmation code, plan ${planId}`,
    text: `Seu código de confirmação do Colofon para o plano ${planId}: ${code}\nValido por 15 minutos.\n\nYour Colofon confirmation code for plan ${planId}: ${code}\nValid for 15 minutes.\n\nColofon never asks for keys or secrets.\n` };
}

export function reportMail(role: "owner" | "guardian", planId: number) {
  const pt = role === "owner"
    ? `Alguém comunicou o seu falecimento no plano ${planId}. Se você está vivo, dê o sinal de vida (check-in) agora: ele cancela qualquer andamento.`
    : `Alguém comunicou o falecimento do titular do plano ${planId}. Isso não confirma nada. Verifique por canais próprios e confirme somente se tiver certeza.`;
  const en = role === "owner"
    ? `Someone reported your death on plan ${planId}. If you are alive, check in now: it cancels any progress.`
    : `Someone reported the death of the owner of plan ${planId}. This confirms nothing. Check through your own channels and confirm only if you are sure.`;
  return { subject: `Colofon: report, plan ${planId}`, text: `${pt}\n\n${en}\n\nColofon never asks for keys or secrets.\n` };
}

async function plan(keeper: Keeper, planId: number) {
  const c = keeper.artifacts.current;
  try {
    const [p, status] = await Promise.all([
      keeper.chain.read<{ owner: string; config: PlanConfig }>(c.registry.contractId, "get_plan", [u64(planId)]),
      keeper.chain.read<PlanStatus>(c.trigger.contractId, "state", [u64(planId)]),
    ]);
    return { owner: p.owner, guardians: p.config.guardians, state: status.state };
  } catch (err) {
    if (err instanceof ContractError && (err.code === 202 || err.code === 302)) throw new NoticeError(404, "plan not found");
    throw err;
  }
}

const needMail = (keeper: Keeper) => {
  if (!keeper.mailer) throw new NoticeError(503, "e-mail is not configured on this keeper");
  return keeper.mailer;
};

/** Registers (or replaces) the notice e-mail of the owner or a guardian and mails the confirmation code. */
export async function saveContact(keeper: Keeper, planId: number, body: any, now = Math.floor(Date.now() / 1000)): Promise<void> {
  const { address, email, signature, signed_at: signedAt } = body ?? {};
  if (typeof address !== "string" || !validEmail(email) || typeof signature !== "string" || !Number.isInteger(signedAt)) throw new NoticeError(400, "invalid request");
  if (Math.abs(now - signedAt) > SIGNATURE_WINDOW_SECS) throw new NoticeError(400, "signature expired: sign again");
  if (!verifySignature(address, contactMessage(planId, address, email, signedAt), signature)) throw new NoticeError(401, "signature does not match");
  const send = needMail(keeper);
  const p = await plan(keeper, planId);
  const role = address === p.owner ? "owner" : p.guardians.includes(address) ? "guardian" : null;
  if (!role) throw new NoticeError(403, "this account is not the owner or a guardian of the plan");
  if (!keeper.db.claimAction(`${planId}:contact-code:${address}:${Math.floor(now / 60)}`, planId, "contact_code")) throw new NoticeError(429, "wait a minute before asking for another code");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  keeper.db.putContact(planId, role, address, email, sha(code), now + CODE_TTL_SECS);
  await send({ to: email, ...codeMail(planId, code) });
}

export function confirmContact(keeper: Keeper, planId: number, body: any, now = Math.floor(Date.now() / 1000)): void {
  const { address, code } = body ?? {};
  if (typeof address !== "string" || typeof code !== "string" || !/^\d{6}$/.test(code)) throw new NoticeError(400, "invalid request");
  const row = keeper.db.contact(planId, address);
  if (!row || !row.code_hash) throw new NoticeError(404, "no pending confirmation");
  if (row.tries >= MAX_CODE_TRIES || now > row.code_expires) throw new NoticeError(410, "code expired: ask for a new one");
  if (!same(sha(code), row.code_hash)) { keeper.db.countTry(planId, address); throw new NoticeError(401, "wrong code"); }
  keeper.db.verifyContact(planId, address);
}

/** Anyone may report. Only e-mail goes out; a plan that is already executed or revoked refuses. */
export async function reportDeath(keeper: Keeper, planId: number, now = Math.floor(Date.now() / 1000)): Promise<void> {
  const send = needMail(keeper);
  const p = await plan(keeper, planId);
  if (p.state > 1) throw new NoticeError(409, "this plan is no longer waiting for a report");
  const hour = Math.floor(now / 3600);
  if (keeper.db.countActions(`report:${hour}`) >= REPORTS_PER_HOUR) throw new NoticeError(429, "too many reports, try again later");
  if (!keeper.db.claimAction(`${planId}:report:${hour}`, planId, "report")) throw new NoticeError(429, "this plan was already reported in the last hour");
  keeper.db.finishAction(`${planId}:report:${hour}`, "done");
  keeper.db.logAction(`report:${hour}:${planId}`, planId, "report");
  for (const c of keeper.db.verifiedContacts(planId)) {
    try { await send({ to: c.email, ...reportMail(c.role, planId) }); }
    catch { /* a failed mailbox must not stop the others; nothing identifying is logged */ }
  }
}
