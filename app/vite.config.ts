import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';
const site = new URL('../site/', import.meta.url).pathname;
export default defineConfig({
  base: './',
  // The generated bindings live outside app/: resolve their dependencies from here.
  resolve: {
    dedupe: ['@stellar/stellar-sdk', 'buffer'],
    alias: process.env.COLOFON_PREVIEW === '1' ? { '@stellar/freighter-api': new URL('./src/wallet-unavailable.ts', import.meta.url).pathname } : {},
  },
  plugins: [{ name: 'colofon-site', configureServer(server) {
    server.middlewares.use((req, _res, next) => { if (req.url?.startsWith('/site/')) req.url = '/@fs/' + site + req.url.slice('/site/'.length); next(); });
  }, closeBundle() { cpSync(site, new URL('./dist/site/', import.meta.url), { recursive: true }); } }],
  server: { fs: { allow: ['..'] }, proxy: { '/api': { target: 'http://127.0.0.1:8787', rewrite: p => p.replace(/^\/api/, '') } } }
});
