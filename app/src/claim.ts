// An heir's claim: reads the proof generated off the app and builds the
// `vault.claim_zk` arguments. Pure functions, no network and no wallet.
import { Address, hash, nativeToScVal, xdr } from '@stellar/stellar-sdk';

/** BLS12-381 scalar field order: the Vault only accepts nullifiers below it. */
const FIELD = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

export type HeirProof = {
  a: Uint8Array; b: Uint8Array; c: Uint8Array;
  /** Public signals, in the circuit's order. */
  root: bigint; bps: number; planId: bigint; nullifier: bigint; recipientHash: bigint;
};

const bad = () => new Error('Não reconheci os arquivos. Carregue o proof.json e o public.json da sua prova.');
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
    if (/"secret"|"proof_input"|heir-kit/.test(text)) throw new Error('Este arquivo contém o seu segredo. Não o carregue aqui: envie apenas o proof.json e o public.json.');
    if (Array.isArray(json)) signals = json;
    else if (json?.pi_a) proof = json;
    else throw bad();
  }
  if (texts.length !== 2 || !proof || !signals || signals.length !== 5) throw bad();
  if (proof.protocol !== 'groth16' || proof.curve !== 'bls12381') throw new Error('A prova precisa ser Groth16 na curva BLS12-381.');
  const [root, bps, planId, nullifier, recipientHash] = signals.map(decimal);
  if (bps < 1n || bps > 10000n) throw new Error('A parte informada na prova é inválida.');
  if (nullifier >= FIELD) throw new Error('A prova tem um identificador fora do formato aceito.');
  return { a: g1(proof.pi_a), b: g2(proof.pi_b), c: g1(proof.pi_c), root, bps: Number(bps), planId, nullifier, recipientHash };
}

/** The same value the Vault computes: sha256 of the address XDR, first 31 bytes. */
export function recipientHash(recipient: string): bigint {
  const digest = hash(new Address(recipient).toScVal().toXDR()) as Uint8Array;
  return BigInt('0x' + Array.from(digest.slice(0, 31), n => n.toString(16).padStart(2, '0')).join(''));
}

/** Checks the proof against what the contracts hold, before asking for a signature. Returns the amount. */
export function checkClaim(proof: HeirProof, plan: { id: string; root: bigint; frozen: bigint; paid: bigint }, recipient: string): bigint {
  if (proof.planId !== BigInt(plan.id)) throw new Error(`Esta prova é do plano nº ${proof.planId}, não do plano nº ${plan.id}.`);
  if (proof.root !== plan.root) throw new Error('A prova não corresponde à lista de herdeiros registrada neste plano.');
  if (proof.recipientHash !== recipientHash(recipient)) throw new Error('A prova foi gerada para outra conta. Ela só paga a conta registrada pelo titular.');
  const value = plan.frozen * BigInt(proof.bps) / 10000n;
  if (value <= 0n || plan.paid + value > plan.frozen) throw new Error('O saldo que resta no cofre não cobre esta parte.');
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
