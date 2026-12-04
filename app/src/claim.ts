// An heir's claim: reads the proof generated off the app and builds the
// `vault.claim_zk` arguments. Pure functions, no network and no wallet.
import { Address, hash, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { AppError, L } from './i18n.ts';

/** BLS12-381 scalar field order: the Vault only accepts nullifiers below it. */
const FIELD = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

export type HeirProof = {
  a: Uint8Array; b: Uint8Array; c: Uint8Array;
  /** Public signals, in the circuit's order. */
  root: bigint; bps: number; planId: bigint; nullifier: bigint; recipientHash: bigint;
};

const bad = () => new AppError(L('Não reconheci os arquivos. Carregue o proof.json e o public.json da sua prova.', 'Unrecognized files. Load the proof.json and public.json of your proof.'));
const decimal = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^\d{1,120}$/.test(value)) throw bad();
  return BigInt(value);
};
/** 48-byte big-endian field element. */
function element(value: unknown): number[] {
  const hex = decimal(value).toString(16).padStart(96, '0');
  if (hex.length !== 96) throw bad();
  return Array.from({ length: 48 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}
const g1 = (p: any) => Uint8Array.from([...element(p?.[0]), ...element(p?.[1])]);
// snarkjs gives [[x.c0, x.c1], [y.c0, y.c1]]; the Soroban host wants x.c1, x.c0, y.c1, y.c0.
const g2 = (p: any) => Uint8Array.from([...element(p?.[0]?.[1]), ...element(p?.[0]?.[0]), ...element(p?.[1]?.[1]), ...element(p?.[1]?.[0])]);

/** Takes the text of `proof.json` and `public.json`, in any order. */
export function parseProof(texts: string[]): HeirProof {
  let proof: any, signals: unknown[] | undefined;
  for (const text of texts) {
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    if (/"secret"|"proof_input"|heir-kit/.test(text)) throw new AppError(L('Este arquivo contém o seu segredo. Não o carregue aqui: envie apenas o proof.json e o public.json.', 'This file holds your secret. Do not load it here: send only proof.json and public.json.'));
    if (Array.isArray(json)) signals = json;
    else if (json?.pi_a) proof = json;
    else throw bad();
  }
  if (texts.length !== 2 || !proof || !signals || signals.length !== 5) throw bad();
  if (proof.protocol !== 'groth16' || proof.curve !== 'bls12381') throw new AppError(L('A prova precisa ser Groth16 na curva BLS12-381.', 'The proof must be Groth16 on the BLS12-381 curve.'));
  const [root, bps, planId, nullifier, recipientHash] = signals.map(decimal);
  if (bps < 1n || bps > 10000n) throw new AppError(L('A parte informada na prova é inválida.', 'The share stated in the proof is invalid.'));
  if (nullifier >= FIELD) throw new AppError(L('A prova tem um identificador fora do formato aceito.', 'The proof has an identifier in an unsupported format.'));
  return { a: g1(proof.pi_a), b: g2(proof.pi_b), c: g1(proof.pi_c), root, bps: Number(bps), planId, nullifier, recipientHash };
}

/** The same value the Vault computes: sha256 of the address XDR, first 31 bytes. */
export function recipientHash(recipient: string): bigint {
  const digest = hash(new Address(recipient).toScVal().toXDR()) as Uint8Array;
  return BigInt('0x' + Array.from(digest.slice(0, 31), n => n.toString(16).padStart(2, '0')).join(''));
}

/** Checks the proof against what the contracts hold, before asking for a signature. Returns the amount. */
export function checkClaim(proof: HeirProof, plan: { id: string; root: bigint; frozen: bigint; paid: bigint }, recipient: string): bigint {
  if (proof.planId !== BigInt(plan.id)) throw new AppError(L(`Esta prova é do plano nº ${proof.planId}, não do plano nº ${plan.id}.`, `This proof is for plan no. ${proof.planId}, not plan no. ${plan.id}.`));
  if (proof.root !== plan.root) throw new AppError(L('A prova não corresponde à lista de herdeiros registrada neste plano.', 'The proof does not match the heir list registered in this plan.'));
  if (proof.recipientHash !== recipientHash(recipient)) throw new AppError(L('A prova foi gerada para outra conta. Ela só paga a conta registrada pelo titular.', 'The proof was generated for another account. It only pays the account the owner registered.'));
  const value = plan.frozen * BigInt(proof.bps) / 10000n;
  if (value <= 0n || plan.paid + value > plan.frozen) throw new AppError(L('O saldo que resta no cofre não cobre esta parte.', 'What is left in the vault does not cover this share.'));
  return value;
}

export function claimArgs(recipient: string, proof: HeirProof): xdr.ScVal[] {
  const field = (key: 'a' | 'b' | 'c') => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: nativeToScVal(proof[key], { type: 'bytes' }) });
  return [
    nativeToScVal(proof.planId, { type: 'u64' }),
    new Address(recipient).toScVal(),
    nativeToScVal(proof.bps, { type: 'u32' }),
    nativeToScVal(proof.nullifier, { type: 'u256' }),
    xdr.ScVal.scvMap([field('a'), field('b'), field('c')]),
  ];
}
