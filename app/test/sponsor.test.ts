import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseProof } from '../src/claim.ts';
import { sponsorAvailable, sponsorBody, sponsoredClaim } from '../src/sponsor.ts';
import { AppError, setLang } from '../src/i18n.ts';

setLang('en');
const dir = new URL('../../contracts/vault/test_fixtures/', import.meta.url);
const text = (n: string) => readFileSync(new URL(n, dir), 'utf8');
const proof = parseProof([text('heir0/proof.json'), text('heir0/public.json')]);
const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const HASH = 'a'.repeat(64);

test('the body has the exact shape and hex lengths the keeper checks', () => {
  const b = sponsorBody('GRECIPIENT', proof);
  assert.deepEqual(Object.keys(b).sort(), ['bps', 'nullifier', 'proof', 'recipient']);
  assert.equal(b.proof.a.length, 192); assert.equal(b.proof.b.length, 384); assert.equal(b.proof.c.length, 192);
  assert.match(b.nullifier, /^\d+$/); assert.equal(b.bps, proof.bps);
});

test('the body matches what scripts/claim-args.mjs prints for the same proof files', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const expected = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/claim-args.mjs', import.meta.url)), fileURLToPath(new URL('heir0', dir))], { encoding: 'utf8' }));
  const b = sponsorBody('G', proof);
  assert.deepEqual(b.proof, expected.proof); assert.equal(b.nullifier, expected.nullifier); assert.equal(b.bps, expected.bps);
});

test('the option is offered only when the route is on and the budget covers one claim', async () => {
  assert.equal(await sponsorAvailable(reply(200, { enabled: true, remaining_stroops: '5000000' })), true);
  assert.equal(await sponsorAvailable(reply(200, { enabled: true, remaining_stroops: '999999' })), false);
  assert.equal(await sponsorAvailable(reply(200, { enabled: false, remaining_stroops: '5000000' })), false);
  assert.equal(await sponsorAvailable(reply(500, {})), false);
  assert.equal(await sponsorAvailable((async () => { throw new Error('down'); }) as unknown as typeof fetch), false);
});

test('a successful claim returns the hash and the fee', async () => {
  assert.deepEqual(await sponsoredClaim('7', 'G', proof, reply(200, { ok: true, tx_hash: HASH, fee: '877598' })), { hash: HASH, fee: 877598n });
});

test('every failure says what happened in plain language and never leaks the proof', async () => {
  for (const [status, expect] of [[409, /already claimed/], [422, /rejected the proof/], [429, /limit/], [502, /nothing was charged/], [503, /is off/], [400, /did not work/]] as const) {
    await assert.rejects(sponsoredClaim('7', 'G', proof, reply(status, { error: 'secret server detail' })), (e: unknown) => e instanceof AppError && expect.test((e as Error).message) && !(e as Error).message.includes('server detail'));
  }
  await assert.rejects(sponsoredClaim('7', 'G', proof, (async () => { throw new Error('offline'); }) as unknown as typeof fetch), /Could not reach/);
  await assert.rejects(sponsoredClaim('7', 'G', proof, reply(200, { ok: true, tx_hash: 'nope' })), /unrecognised/);
});
