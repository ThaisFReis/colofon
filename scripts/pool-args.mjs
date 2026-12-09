// Converts snarkjs proof.json/public.json of a pool circuit into call arguments.
// usage: node scripts/pool-args.mjs <dir> withdraw|exit [--tamper-proof]
// withdraw → { proof, note_root, released_root, denom, nullifier }  (pool.withdraw / POST /pool/withdraw)
// exit     → { proof, note_root, denom, plan_id, nullifier }        (pool.exit / pool.clawback)
// Proof points as hex in the Soroban host format (same encoding as claim-args.mjs).
import { readFileSync } from "node:fs";
const [dir, kind] = process.argv.slice(2);
const tamper = process.argv.includes("--tamper-proof");
const proof = JSON.parse(readFileSync(`${dir}/proof.json`, "utf8"));
const pub = JSON.parse(readFileSync(`${dir}/public.json`, "utf8"));
const fp = (d) => BigInt(d).toString(16).padStart(96, "0");
const g1 = (p) => fp(p[0]) + fp(p[1]);
const g2 = (p) => fp(p[0][1]) + fp(p[0][0]) + fp(p[1][1]) + fp(p[1][0]);
const p = { a: g1(proof.pi_a), b: g2(proof.pi_b), c: tamper ? g1(proof.pi_a) : g1(proof.pi_c) };
const out = kind === "withdraw"
  ? { proof: p, note_root: pub[0], released_root: pub[1], denom: pub[2], nullifier: pub[3] }
  : kind === "exit"
    ? { proof: p, note_root: pub[0], denom: pub[1], plan_id: pub[2], nullifier: pub[3] }
    : (() => { throw new Error("kind must be withdraw or exit"); })();
console.log(JSON.stringify(out));
