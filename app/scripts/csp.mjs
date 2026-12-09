// Content-Security-Policy for the published app. The heir's secret is read by this page, so the point of the policy is
// to stop an injected script from sending it anywhere: `connect-src` lists the only hosts the page may talk to, and
// scripts may only come from the app's own files. Built from the same VITE_* variables the app reads, so the policy
// and the app cannot drift apart. Pure: no I/O.

const origin = (url) => { try { const u = new URL(url, 'https://same.invalid'); return u.hostname === 'same.invalid' ? null : u.origin; } catch { return null; } };
const extra = (list) => String(list || '').split(/[\s,]+/).filter((h) => /^(https|wss):\/\/[a-z0-9.*-]+(:\d+)?$/i.test(h));

/**
 * env: { VITE_RPC_URL, VITE_KEEPER_API, VITE_NIDO_BASE, VITE_CSP_EXTRA_CONNECT }.
 * Anything else the deployment talks to (a WalletConnect relay, for example) goes in VITE_CSP_EXTRA_CONNECT, as
 * space- or comma-separated https:// or wss:// origins. Nothing is allowed that is not listed.
 */
export function buildCsp(env = {}) {
  const connect = [...new Set([
    "'self'",
    origin(env.VITE_RPC_URL || 'https://soroban-testnet.stellar.org'),
    'https://horizon-testnet.stellar.org',
    origin(env.VITE_KEEPER_API),
    origin(env.VITE_NIDO_BASE),
    ...extra(env.VITE_CSP_EXTRA_CONNECT),
  ].filter(Boolean))];
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",   // snarkjs runs WebAssembly; no inline or remote script
    "worker-src 'self' blob:",                  // snarkjs starts its workers from blob: URLs
    "style-src 'self' 'unsafe-inline'",         // React style attributes and the wallet picker's styles
    "img-src 'self' data: https://stellar.creit.tech", // wallet logos in the picker; an image URL could carry data, so no open https:
    "font-src 'self'",
    `connect-src ${connect.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}
