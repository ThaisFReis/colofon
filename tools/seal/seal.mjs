// Encrypted packages handed over off-chain:
//   - the estate list, for the administrator or executor: who the heirs are and
//     each one's share. Heir secrets are never included.
//   - the kit, for one heir: that heir's secret and Merkle path, nobody else's.
//
//   node tools/seal/seal.mjs keygen --out <key.pem>
//       run by the recipient; prints the public key to send to the owner
//   node tools/seal/seal.mjs seal --plan <plan.json> --to <public key> --out <package.json>
//       [--contract <registry id>] [--network testnet]
//   node tools/seal/seal.mjs kit  --plan <plan.json> --heir <i> --out <file>
//       (--to <public key> | --print yes)   without a key: a printable envelope
//   node tools/seal/seal.mjs open --in <package.json> --key <key.pem>
//   `kit` needs tools/heir-tree built: it computes the Merkle path.
//
// X25519 (ephemeral) + HKDF-SHA256 + AES-256-GCM, node:crypto only. All three
// are also in the browser's WebCrypto, so a web page can open a package.
//
// The package is confidential and tamper-evident, but it does not prove who made
// it: anyone with the public key can seal one. The owner records the printed
// sha256 (for example in the will) and the recipient checks it on opening.
import { execFileSync } from "node:child_process";
import {
  createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey,
  diffieHellman, generateKeyPairSync, hkdfSync, randomBytes,
} from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const FORMAT = "colofon-seal-v1";
const SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex"); // DER header of an X25519 public key

const rawPublic = (key) => key.export({ type: "spki", format: "der" }).subarray(SPKI_PREFIX.length);
function publicFromRaw(b64) {
  const raw = Buffer.from(b64, "base64");
  if (raw.length !== 32) throw new Error("invalid public key: expected 32 bytes in base64");
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), type: "spki", format: "der" });
}

function sealingKey(privateKey, publicKey, ephemeralRaw, recipientRaw) {
  const shared = diffieHellman({ privateKey, publicKey });
  return Buffer.from(hkdfSync("sha256", shared, Buffer.concat([ephemeralRaw, recipientRaw]), FORMAT, 32));
}

export function keygen() {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return { publicKey: rawPublic(publicKey).toString("base64"), privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }) };
}

/** Picks what the recipient needs from heir-tree's plan.json, leaving the secrets behind. */
export function estateContents(plan, { contract, network }) {
  return {
    type: "estate-list",
    plan_id: plan.plan_id,
    network,
    registry: contract,
    heirs_root: plan.root,
    heirs: plan.heirs.map((h) => ({ address: h.recipient, bps: h.bps })),
  };
}

/** One heir's kit. `input` is heir-tree's proof input for that heir. */
export function kitContents(plan, index, input, { contract, network }) {
  const heir = plan.heirs[index];
  if (!heir) throw new Error(`the plan has no heir ${index}`);
  return { type: "heir-kit", network, registry: contract, recipient: heir.recipient, proof_input: input };
}

export function envelope(kit) {
  return `COLOFON - HEIR KIT / KIT DO HERDEIRO
Plan / Plano: ${kit.proof_input.plan_id} (${kit.network})
Registry: ${kit.registry}
Pays only to / Paga somente para: ${kit.recipient}

This page holds your secret. Keep it like a document of value and show it to no one.
Esta folha contem o seu segredo. Guarde como um documento de valor e nao mostre a ninguem.

${JSON.stringify(kit, null, 2)}
`;
}

function proofInput(planPath, index) {
  const bin = fileURLToPath(new URL("../heir-tree/target/release/heir-tree", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "colofon-kit-")); // 0700; removed below
  try {
    const out = join(dir, "input.json");
    execFileSync(bin, ["input", "--plan", planPath, "--heir", String(index), "--out", out], { stdio: "pipe" });
    return JSON.parse(readFileSync(out, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function seal(contents, recipientPublicB64) {
  const recipient = publicFromRaw(recipientPublicB64);
  const ephemeral = generateKeyPairSync("x25519");
  const ephemeralRaw = rawPublic(ephemeral.publicKey);
  const key = sealingKey(ephemeral.privateKey, recipient, ephemeralRaw, rawPublic(recipient));
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(FORMAT));
  const data = Buffer.concat([cipher.update(JSON.stringify(contents), "utf8"), cipher.final()]);
  return {
    format: FORMAT,
    ephemeral: ephemeralRaw.toString("base64"),
    nonce: nonce.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

export function open(pkg, privateKeyPem) {
  if (pkg.format !== FORMAT) throw new Error(`unknown package format: ${pkg.format}`);
  const privateKey = createPrivateKey(privateKeyPem);
  const ephemeralRaw = Buffer.from(pkg.ephemeral, "base64");
  const key = sealingKey(privateKey, publicFromRaw(pkg.ephemeral), ephemeralRaw, rawPublic(createPublicKey(privateKey)));
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(pkg.nonce, "base64"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(FORMAT));
  decipher.setAuthTag(Buffer.from(pkg.tag, "base64"));
  const text = Buffer.concat([decipher.update(Buffer.from(pkg.data, "base64")), decipher.final()]);
  return JSON.parse(text.toString("utf8"));
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function main([command, ...rest]) {
  const args = {};
  for (let i = 0; i < rest.length; i += 2) args[rest[i].replace(/^--/, "")] = rest[i + 1];
  const need = (name) => {
    if (!args[name]) throw new Error(`missing --${name}`);
    return args[name];
  };
  const network = args.network ?? "testnet";
  const registry = () => args.contract ?? JSON.parse(readFileSync(new URL("../../caatinga.artifacts.json", import.meta.url)))
    .networks[network].contracts.registry.contractId;
  if (command === "keygen") {
    const k = keygen();
    // "wx": never overwrite a private key
    writeFileSync(need("out"), k.privateKeyPem, { mode: 0o600, flag: "wx" });
    console.log(`public key (send this to the plan owner): ${k.publicKey}`);
  } else if (command === "seal") {
    const plan = JSON.parse(readFileSync(need("plan"), "utf8"));
    const out = JSON.stringify(seal(estateContents(plan, { contract: registry(), network }), need("to")), null, 2);
    writeFileSync(need("out"), out);
    console.log(`sealed ${plan.heirs.length} heirs of plan ${plan.plan_id} into ${args.out}`);
    console.log(`sha256 (record it, e.g. in the will): ${sha256(out)}`);
  } else if (command === "kit") {
    if (!args.to && !args.print) throw new Error("give --to <public key> or --print yes");
    const plan = JSON.parse(readFileSync(need("plan"), "utf8"));
    const index = Number(need("heir"));
    const kit = kitContents(plan, index, proofInput(args.plan, index), { contract: registry(), network });
    const out = args.to ? JSON.stringify(seal(kit, args.to), null, 2) : envelope(kit);
    writeFileSync(need("out"), out, { mode: 0o600, flag: "wx" });
    console.log(`${args.to ? "sealed" : "printable"} kit for heir ${index} written to ${args.out}`);
    if (!args.to) console.log("it is NOT encrypted: print it, hand it over and delete the file");
  } else if (command === "open") {
    const bytes = readFileSync(need("in"));
    console.error(`sha256: ${sha256(bytes)} (compare with the one the owner recorded)`);
    console.log(JSON.stringify(open(JSON.parse(bytes), readFileSync(need("key"), "utf8")), null, 2));
  } else {
    throw new Error("usage: seal.mjs keygen|seal|kit|open (see the header of this file)");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`error: ${err.message}`);
    process.exit(1);
  }
}
