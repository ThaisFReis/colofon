import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkClaim, claimArgs, parseProof, recipientHash } from '../src/claim.ts';

// Real proofs, the same ones the Vault tests verify on a Soroban host.
const dir = new URL('../../contracts/vault/test_fixtures/', import.meta.url);
const text = (name: string) => readFileSync(new URL(name, dir), 'utf8');
const root = BigInt(text('root.txt').trim());
const heir = (n: number) => ({ files: [text(`heir${n}/proof.json`), text(`heir${n}/public.json`)], to: text(`heir${n}/recipient.txt`).trim() });
const plan = { id: '1', root, frozen: 10000000000n, paid: 0n };

test('a real proof matches its plan and recipient, in either file order', () => {
  const { files, to } = heir(0);
  const proof = parseProof([...files].reverse());
  assert.equal(recipientHash(to), proof.recipientHash);
  assert.equal(checkClaim(proof, plan, to), 6000000000n);
  assert.equal(claimArgs(to, proof).length, 5);
});

test('proof points are encoded like the command line tool does', () => {
  const folder = fileURLToPath(new URL('heir0', dir));
  const expected = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/claim-args.mjs', import.meta.url)), folder], { encoding: 'utf8' }));
  const proof = parseProof(heir(0).files);
  for (const point of ['a', 'b', 'c'] as const) assert.equal(Buffer.from(proof[point]).toString('hex'), expected.proof[point]);
  assert.equal(String(proof.nullifier), expected.nullifier);
});

test('another recipient, plan, root or an exhausted vault is refused before signing', () => {
  const proof = parseProof(heir(0).files);
  const to = heir(0).to;
  assert.throws(() => checkClaim(proof, plan, heir(1).to), /outra conta/);
  assert.throws(() => checkClaim(proof, { ...plan, id: '2' }, to), /plano nº 1/);
  assert.throws(() => checkClaim(proof, { ...plan, root: root + 1n }, to), /não corresponde/);
  assert.throws(() => checkClaim(proof, { ...plan, paid: 5000000000n }, to), /não cobre/);
});

test('files holding the secret and unrelated files are refused', () => {
  const [proof, signals] = heir(0).files;
  assert.throws(() => parseProof(['{"secret":"1","bps":"6000"}', signals]), /segredo/);
  assert.throws(() => parseProof(['{"type":"heir-kit"}', signals]), /segredo/);
  assert.throws(() => parseProof([proof]), /Não reconheci/);
  assert.throws(() => parseProof([proof, proof]), /Não reconheci/);
  assert.throws(() => parseProof(['not json', signals]), /Não reconheci/);
});
