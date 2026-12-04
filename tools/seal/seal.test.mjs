import assert from "node:assert/strict";
import { test } from "node:test";
import { envelope, estateContents, keygen, kitContents, open, seal } from "./seal.mjs";

const plan = {
  plan_id: "7",
  root: "123",
  heirs: [
    { secret: "999999999999", bps: 6000, recipient: "GHEIRONE" },
    { secret: "888888888888", bps: 4000, recipient: "GHEIRTWO" },
  ],
};
const contents = estateContents(plan, { contract: "CREGISTRY", network: "testnet" });

test("the recipient opens what was sealed for them", () => {
  const k = keygen();
  assert.deepEqual(open(seal(contents, k.publicKey), k.privateKeyPem), contents);
});

test("heir secrets never go into the package", () => {
  const text = JSON.stringify(contents);
  for (const h of plan.heirs) assert.ok(!text.includes(h.secret));
  assert.deepEqual(contents.heirs[0], { address: "GHEIRONE", bps: 6000 });
});

test("the sealed file reveals nothing about the heirs", () => {
  const text = JSON.stringify(seal(contents, keygen().publicKey));
  assert.ok(!text.includes("GHEIRONE") && !text.includes("CREGISTRY"));
});

test("another key cannot open it", () => {
  const pkg = seal(contents, keygen().publicKey);
  assert.throws(() => open(pkg, keygen().privateKeyPem));
});

test("a tampered package is rejected", () => {
  const k = keygen();
  const pkg = seal(contents, k.publicKey);
  const data = Buffer.from(pkg.data, "base64");
  data[0] ^= 1;
  assert.throws(() => open({ ...pkg, data: data.toString("base64") }, k.privateKeyPem));
});

// The format must open with WebCrypto alone (GCM there expects data || tag).
test("a browser can open the package with WebCrypto", async () => {
  const { webcrypto } = await import("node:crypto");
  const { createPrivateKey, createPublicKey } = await import("node:crypto");
  const k = keygen();
  const pkg = seal(contents, k.publicKey);
  const bytes = (b64) => Buffer.from(b64, "base64");
  const subtle = webcrypto.subtle;
  const privateKey = createPrivateKey(k.privateKeyPem);
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" });
  const own = createPublicKey(privateKey).export({ type: "spki", format: "der" }).subarray(-32);
  const priv = await subtle.importKey("pkcs8", pkcs8, { name: "X25519" }, false, ["deriveBits"]);
  const eph = await subtle.importKey("raw", bytes(pkg.ephemeral), { name: "X25519" }, false, []);
  const shared = await subtle.deriveBits({ name: "X25519", public: eph }, priv, 256);
  const base = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const key = await subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: Buffer.concat([bytes(pkg.ephemeral), own]), info: Buffer.from(pkg.format) },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const clear = await subtle.decrypt(
    { name: "AES-GCM", iv: bytes(pkg.nonce), additionalData: Buffer.from(pkg.format) },
    key, Buffer.concat([bytes(pkg.data), bytes(pkg.tag)]));
  assert.deepEqual(JSON.parse(Buffer.from(clear).toString("utf8")), contents);
});

test("a kit carries only its own heir's secret", () => {
  const input = { plan_id: "7", secret: plan.heirs[1].secret, path_elements: ["1"] };
  const kit = kitContents(plan, 1, input, { contract: "CREGISTRY", network: "testnet" });
  assert.equal(kit.recipient, "GHEIRTWO");
  assert.ok(!JSON.stringify(kit).includes(plan.heirs[0].secret));
  assert.ok(!envelope(kit).includes(plan.heirs[0].secret) && envelope(kit).includes("GHEIRTWO"));
  const k = keygen();
  assert.deepEqual(open(seal(kit, k.publicKey), k.privateKeyPem), kit);
  assert.throws(() => kitContents(plan, 2, input, {}), /no heir 2/);
});

test("a malformed public key is refused", () => {
  assert.throws(() => seal(contents, "c2hvcnQ="), /invalid public key/);
});
