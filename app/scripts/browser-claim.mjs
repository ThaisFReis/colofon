// Drives the real heir screen in headless Chromium: pastes the kit, lets the page build the proof, and presses the
// fee-free claim button. No wallet is connected. Used by scripts/e2e-heir-browser.sh, which creates and releases the plan.
//
//   node scripts/browser-claim.mjs <plan.json> <plan id> <heir index> <keeper api url> <registry id>
//
// Prints one JSON line. The kit is a throwaway test fixture and is never written to the output.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envelope, kitContents } from '../../tools/seal/seal.mjs';

const [planFile, planId, heirIndex, api, registry] = process.argv.slice(2);
const root = fileURLToPath(new URL('../../', import.meta.url));
const app = join(root, 'app');
const tree = join(root, 'tools/heir-tree/target/release/heir-tree');
const chromium = process.env.CHROMIUM || '/usr/bin/chromium';
const dir = mkdtempSync(join(tmpdir(), 'colofon-browser-claim-'));
const kids = [];
const cleanup = () => { for (const k of kids) { try { k.kill('SIGKILL'); } catch {} } rmSync(dir, { recursive: true, force: true }); };
process.on('exit', cleanup);
const fail = (message, extra = {}) => { console.log(JSON.stringify({ ok: false, error: message, ...extra })); process.exit(1); };

const plan = JSON.parse(readFileSync(planFile, 'utf8'));
const recipient = plan.heirs[Number(heirIndex)].recipient;
execFileSync(tree, ['input', '--plan', planFile, '--heir', heirIndex, '--recipient', recipient, '--out', join(dir, 'input.json')], { stdio: 'pipe' });
const kitText = envelope(kitContents(plan, Number(heirIndex), JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8')), { contract: registry, network: 'testnet' }));

kids.push(spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5198', '--strictPort'], { cwd: app, stdio: 'ignore', env: { ...process.env, VITE_KEEPER_API: api } }));
kids.push(spawn(chromium, ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9334', `--user-data-dir=${join(dir, 'profile')}`, 'about:blank'], { stdio: 'ignore' }));
const until = async (fn, what, ms = 60000) => { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() > end) fail(`timed out waiting for ${what}`, { log }); await new Promise(r => setTimeout(r, 400)); } };
const log = [];
await until(() => fetch('http://127.0.0.1:5198/app/').then(r => r.ok), 'the dev server');
const page = await until(async () => (await (await fetch('http://127.0.0.1:9334/json')).json()).find(t => t.type === 'page'), 'Chromium');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
let id = 0; const waiting = new Map();
ws.onmessage = m => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') log.push('exception: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).split('\n')[0]);
};
const cdp = (method, params = {}) => new Promise(ok => { const n = ++id; waiting.set(n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async expression => (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const bodyText = () => evaluate('document.body.innerText');
const clickButton = re => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => ${re}.test(x.textContent) && !x.disabled); if (!b) return false; b.click(); return true; })()`);

await cdp('Runtime.enable'); await cdp('Page.enable');
await cdp('Page.navigate', { url: `http://127.0.0.1:5198/app/#tela=parte&plano=${planId}` });
const t0 = Date.now(); const stamps = {};
await until(() => evaluate(`!!document.getElementById('heir-kit-text') && !document.getElementById('heir-kit-text').disabled`), 'the heir screen with claims open', 90000);
stamps.screen = Date.now() - t0;
await evaluate(`document.getElementById('heir-kit-text').closest('details').open = true; document.getElementById('heir-kit-text').value = ${JSON.stringify(kitText)}; true`);
if (!await until(() => clickButton(/Gerar minha prova|Build my proof/), 'the build button')) fail('no build button');
const tProof = Date.now();
await until(() => evaluate(`[...document.querySelectorAll('button')].some(b => /sem assinar e sem taxa|no signing and no fee/.test(b.textContent))`), 'the fee-free button', 180000);
stamps.proofAndCheck = Date.now() - tProof;
const review = await bodyText();
const received = /(?:Você vai receber|You will receive)\s+([^\n]+?)\s+(?:na conta|in account)/.exec(review)?.[1] ?? '';
const kitStillInPage = await evaluate(`document.getElementById('heir-kit-text').value`);
await until(() => clickButton(/sem assinar e sem taxa|no signing and no fee/), 'the fee-free click');
const tSend = Date.now();
await until(() => bodyText().then(t => /Sua parte foi enviada|Your share was sent/.test(t) || /não funcionou|did not work|recusou|rejected/.test(t)), 'the result', 120000);
stamps.send = Date.now() - tSend;
const after = await bodyText();
const hash = await evaluate(`(document.querySelector('a[href*="/explorer/testnet/tx/"]')?.href || '').split('/tx/')[1] || ''`);
const secret = JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8')).secret;
console.log(JSON.stringify({
  ok: /Sua parte foi enviada|Your share was sent/.test(after), recipient, received, hash, stamps,
  kitClearedFromTextarea: kitStillInPage === '',
  secretInPageText: after.includes(secret),
  log,
}));
process.exit(0);
