import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCsp } from '../scripts/csp.mjs';

const directive = (csp: string, name: string) => csp.split('; ').find(d => d.startsWith(name + ' '))?.slice(name.length + 1) ?? '';

test('scripts run only from the app itself, with WebAssembly allowed and no eval or inline code', () => {
  const script = directive(buildCsp(), 'script-src');
  assert.equal(script, "'self' 'wasm-unsafe-eval'");
  assert.ok(!/unsafe-eval'|unsafe-inline|https?:|\*/.test(script.replace("'wasm-unsafe-eval'", '')));
});

test('the page may talk only to the RPC, Horizon and itself by default', () => {
  assert.equal(directive(buildCsp(), 'connect-src'), "'self' https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org");
});

test('the deployment hosts come from the same variables the app reads', () => {
  const c = directive(buildCsp({ VITE_RPC_URL: 'https://rpc.example.org/path', VITE_KEEPER_API: 'https://keeper.example.org/api', VITE_NIDO_BASE: 'https://test.nido.fyi' }), 'connect-src');
  assert.match(c, /https:\/\/rpc\.example\.org(?!\/)/); assert.match(c, /https:\/\/keeper\.example\.org(?!\/)/); assert.match(c, /https:\/\/test\.nido\.fyi/);
  assert.ok(!c.includes('soroban-testnet'), 'a custom RPC replaces the default');
});

test('a same-origin keeper path adds no host', () => {
  assert.equal(directive(buildCsp({ VITE_KEEPER_API: '/api' }), 'connect-src'), "'self' https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org");
});

test('extra hosts are accepted only as exact https or wss origins; wildcards and plain http are dropped', () => {
  const c = directive(buildCsp({ VITE_CSP_EXTRA_CONNECT: 'wss://relay.example.org, https://ok.example.org:8443 http://evil.test * https://*.wild.test javascript:alert(1) https://a.test/path' }), 'connect-src');
  assert.match(c, /wss:\/\/relay\.example\.org/); assert.match(c, /https:\/\/ok\.example\.org:8443/);
  assert.ok(!/evil|javascript|a\.test/.test(c) && !c.split(' ').includes('*'));
});

test('images are not open to every https host, because an image address can carry data out', () => {
  assert.equal(directive(buildCsp(), 'img-src'), "'self' data: https://stellar.creit.tech");
  assert.equal(directive(buildCsp(), 'object-src'), "'none'");
  assert.equal(directive(buildCsp(), 'default-src'), "'self'");
});
