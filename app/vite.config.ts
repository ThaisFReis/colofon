import { cpSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { buildCsp } from './scripts/csp.mjs';
const site = fileURLToPath(new URL('../site/', import.meta.url));
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
// One copy of the circuit files lives in tools/prove/circuit; the app serves them so the heir's browser can build the proof.
const circuit = fileURLToPath(new URL('../tools/prove/circuit/', import.meta.url));
const types: Record<string, string> = { '.wasm': 'application/wasm', '.json': 'application/json', '.zkey': 'application/octet-stream', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
// Published layout: the landing page at the root and the app under /app/. The dev server mirrors it.
export default defineConfig(({ command, mode, isPreview, isSsrBuild }) => ({
  base: command === 'serve' && !isPreview ? '/app/' : './',
  build: { outDir: isPreview ? 'dist' : 'dist/app' },
  // The generated bindings live outside app/: resolve their dependencies from here.
  resolve: {
    dedupe: ['@stellar/stellar-sdk', 'buffer'],
    alias: (process.env.COLOFON_PREVIEW === '1' ? { './wallet.ts': new URL('./src/wallet-unavailable.ts', import.meta.url).pathname } : {}) as Record<string, string>,
  },
  plugins: [{
    // The built app carries a Content-Security-Policy (scripts/csp.mjs). Not in dev, where Vite's own client needs inline code.
    name: 'colofon-csp', apply: 'build',
    transformIndexHtml: { order: 'post', handler: (html: string) => process.env.COLOFON_NO_CSP === '1' ? html : html.replace('<meta charset="UTF-8">', `<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${buildCsp(loadEnv(mode, process.cwd(), 'VITE_')).replace(/"/g, '&quot;')}">`) },
  }, { name: 'colofon-site',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const circuitFile = /^\/app\/circuit\/(heir_membership\.wasm|heir_membership\.zkey|verification_key\.json)$/.exec((req.url || '').split('?')[0]);
        if (circuitFile) { res.setHeader('Content-Type', types[extname(circuitFile[1])] || 'application/octet-stream'); return res.end(readFileSync(join(circuit, circuitFile[1]))); }
        const path = decodeURIComponent((req.url || '/').split('?')[0]);
        let file = join(site, normalize(path));
        if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
        if (path.startsWith('/app') || !file.startsWith(site) || !existsSync(file)) return next();
        res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    buildStart() { if (command === 'build' && !isSsrBuild) rmSync(dist, { recursive: true, force: true }); },
    closeBundle() { if (command === 'build' && !isSsrBuild) { cpSync(site, dist, { recursive: true }); cpSync(circuit, join(dist, isPreview ? 'circuit' : 'app/circuit'), { recursive: true }); } },
  }],
  server: { fs: { allow: ['..'] }, proxy: { '/api': { target: 'http://127.0.0.1:8787', rewrite: p => p.replace(/^\/api/, '') } } }
}));
