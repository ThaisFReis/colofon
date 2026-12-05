// Turns an heir's kit into the two files the web app takes: proof.json and public.json.
// Runs entirely on the heir's computer; the secret is never written anywhere.
//
//   node tools/prove/prove.mjs <kit file> [--key <key.pem>] [--out <folder>]
//
// The kit is the printable envelope or the sealed package made by tools/seal.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as snarkjs from "snarkjs";
import { open } from "../seal/seal.mjs";

const circuit = (name) => fileURLToPath(new URL(`circuit/${name}`, import.meta.url));

/** Reads a kit from the text of the file. Error messages never quote the file. */
export function readKit(text, privateKeyPem) {
  let json;
  try {
    json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    throw new Error("this file is not a Colofon heir kit");
  }
  if (json.format) {
    if (!privateKeyPem) throw new Error("this kit is sealed: pass your key with --key <key.pem>");
    try {
      json = open(json, privateKeyPem);
    } catch {
      throw new Error("could not open the kit: wrong key, or the file was changed");
    }
  }
  if (json.type !== "heir-kit" || !json.proof_input?.secret) throw new Error("this file is not a Colofon heir kit");
  return json;
}

/** Builds the proof and checks it against the verification key before returning it. */
export async function prove(kit) {
  let result;
  try {
    result = await snarkjs.groth16.fullProve(kit.proof_input, circuit("heir_membership.wasm"), circuit("heir_membership.zkey"));
  } catch {
    // The library's message may include the inputs, so it is not repeated.
    throw new Error("the kit does not produce a valid proof: it may be damaged or edited");
  }
  const vk = JSON.parse(readFileSync(circuit("verification_key.json"), "utf8"));
  if (!(await snarkjs.groth16.verify(vk, result.publicSignals, result.proof))) throw new Error("the generated proof does not verify");
  return result;
}

/** snarkjs keeps worker threads alive until the curves are released. */
export async function release() {
  await globalThis.curve_bls12381?.terminate();
}

async function main(argv) {
  const [file, ...rest] = argv;
  const args = {};
  for (let i = 0; i < rest.length; i += 2) args[rest[i].replace(/^--/, "")] = rest[i + 1];
  if (!file || file.startsWith("--")) throw new Error("usage: prove.mjs <kit file> [--key <key.pem>] [--out <folder>]");
  const kit = readKit(readFileSync(file, "utf8"), args.key && readFileSync(args.key, "utf8"));
  const { proof, publicSignals } = await prove(kit);
  const out = args.out ?? "proof";
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "proof.json"), JSON.stringify(proof, null, 2));
  writeFileSync(join(out, "public.json"), JSON.stringify(publicSignals, null, 2));
  console.log(`proof for plan ${kit.proof_input.plan_id} (${kit.network}), share ${Number(kit.proof_input.bps) / 100}%`);
  console.log(`it pays only this account: ${kit.recipient}`);
  console.log(`load these two files in the app: ${join(out, "proof.json")} and ${join(out, "public.json")}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await main(process.argv.slice(2));
  } catch (err) {
    console.error(`error: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await release();
  }
}
