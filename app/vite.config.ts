import { cpSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
const site = fileURLToPath(new URL('../site/', import.meta.url));
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
// Published layout: the landing page at the root and the app under /app/. The dev server mirrors it.
export default defineConfig(({ command, isPreview, isSsrBuild }) => ({
  base: command === 'serve' && !isPreview ? '/app/' : './',
  build: { outDir: isPreview ? 'dist' : 'dist/app' },
  // The generated bindings live outside app/: resolve their dependencies from here.
  resolve: {
    dedupe: ['@stellar/stellar-sdk', 'buffer'],
    alias: (process.env.COLOFON_PREVIEW === '1' ? { '@stellar/freighter-api': new URL('./src/wallet-unavailable.ts', import.meta.url).pathname } : {}) as Record<string, string>,
  },
  plugins: [{ name: 'colofon-site',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url || '/').split('?')[0]);
        let file = join(site, normalize(path));
        if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
        if (path.startsWith('/app') || !file.startsWith(site) || !existsSync(file)) return next();
        res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    buildStart() { if (command === 'build' && !isSsrBuild) rmSync(dist, { recursive: true, force: true }); },
    closeBundle() { if (command === 'build' && !isSsrBuild) cpSync(site, dist, { recursive: true }); },
  }],
  server: { fs: { allow: ['..'] }, proxy: { '/api': { target: 'http://127.0.0.1:8787', rewrite: p => p.replace(/^\/api/, '') } } }
}));
