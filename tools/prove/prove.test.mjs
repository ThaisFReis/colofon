// Needs tools/heir-tree built (`npm test` at the root does it).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { envelope, keygen, kitContents, seal } from "../seal/seal.mjs";
import { prove, readKit, release } from "./prove.mjs";

const tree = fileURLToPath(new URL("../heir-tree/target/release/heir-tree", import.meta.url));
const script = fileURLToPath(new URL("prove.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "colofon-prove-"));
after(async () => {
  rmSync(dir, { recursive: true, force: true });
  await release();
});

const heirs = ["CBRTX7AUVEFDVW6WHUYME6TMSMX5UWAJPSYL5VS556ZLBLOV3GWLWQ37", "CBRSDBTE4LJD4ZWQW4RROI4UGJ2ZNL4P42TNAFM3O7CDGZPLLKY5DST6"];
const planFile = join(dir, "plan.json");
execFileSync(tree, ["plan", "--plan-id", "7", "--heirs", `6000:${heirs[0]},4000:${heirs[1]}`, "--out", planFile], { stdio: "pipe" });
const plan = JSON.parse(readFileSync(planFile, "utf8"));
execFileSync(tree, ["input", "--plan", planFile, "--heir", "1", "--out", join(dir, "input.json")], { stdio: "pipe" });
const input = JSON.parse(readFileSync(join(dir, "input.json"), "utf8"));
const kit = kitContents(plan, 1, input, { contract: "CREGISTRY", network: "testnet" });

test("a printed kit becomes the two files the app takes, without the secret", () => {
  const file = join(dir, "kit.txt");
  writeFileSync(file, envelope(kit));
  const out = join(dir, "proof");
  const log = execFileSync(process.execPath, [script, file, "--out", out], { encoding: "utf8" });
  assert.deepEqual(readdirSync(out).sort(), ["proof.json", "public.json"]);
  const [root, bps, planId] = JSON.parse(readFileSync(join(out, "public.json"), "utf8"));
  assert.deepEqual([root, bps, planId], [plan.root, "4000", "7"]);
  const everything = log + readFileSync(join(out, "proof.json"), "utf8") + readFileSync(join(out, "public.json"), "utf8");
  assert.ok(!everything.includes(input.secret));
});

test("a sealed kit needs the heir's own key", () => {
  const k = keygen();
  const sealed = JSON.stringify(seal(kit, k.publicKey));
  assert.deepEqual(readKit(sealed, k.privateKeyPem), kit);
  assert.throws(() => readKit(sealed), /--key/);
  assert.throws(() => readKit(sealed, keygen().privateKeyPem), /wrong key/);
});

test("an edited share produces no proof and does not echo the secret", async () => {
  const edited = { ...kit, proof_input: { ...kit.proof_input, bps: "9000" } };
  await assert.rejects(prove(edited), (error) => /damaged or edited/.test(error.message) && !error.message.includes(input.secret));
  assert.throws(() => readKit("not a kit"), /not a Colofon heir kit/);
  assert.ok(!existsSync(join(dir, "never")));
});
