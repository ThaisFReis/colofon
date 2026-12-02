// Converte proof.json/public.json do snarkjs nos argumentos de vault.claim_zk.
// uso: node scripts/claim-args.mjs <dir_com_proof_e_public> [--tamper-proof]
// Saída (JSON): { proof: {a,b,c} em hex no formato do host Soroban, bps, nullifier }
import { readFileSync } from "node:fs";
const dir = process.argv[2];
const tamper = process.argv.includes("--tamper-proof");
const proof = JSON.parse(readFileSync(`${dir}/proof.json`, "utf8"));
const pub = JSON.parse(readFileSync(`${dir}/public.json`, "utf8"));
const fp = (d) => BigInt(d).toString(16).padStart(96, "0"); // 48 bytes big-endian
const g1 = (p) => fp(p[0]) + fp(p[1]);
// snarkjs: [[x.c0, x.c1], [y.c0, y.c1]]; host Soroban: x.c1 || x.c0 || y.c1 || y.c0
const g2 = (p) => fp(p[0][1]) + fp(p[0][0]) + fp(p[1][1]) + fp(p[1][0]);
let c = g1(proof.pi_c);
if (tamper) c = g1(proof.pi_a); // ponto válido da curva, prova errada
console.log(JSON.stringify({
  proof: { a: g1(proof.pi_a), b: g2(proof.pi_b), c },
  bps: Number(pub[1]),
  nullifier: pub[3],
}));
