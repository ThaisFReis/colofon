// Manual gate: builds a real heir proof in a real (headless) Chromium, with the app's own code, and
// compares it with what heir-tree committed to. Needs tools/heir-tree built, Chromium, and Node 22+.
//
//   node scripts/browser-prove.mjs            (from app/)
//
// Writes docs/evidence/browser-prove-<timestamp>.txt. The kit is a throwaway test fixture.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envelope, kitContents } from '../../tools/seal/seal.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const app = join(root, 'app');
const tree = join(root, 'tools/heir-tree/target/release/heir-tree');
const chromium = process.env.CHROMIUM || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(p => { try { readFileSync(p); return true; } catch { return false; } });
if (!chromium) throw new Error('set CHROMIUM to a Chromium binary');
const dir = mkdtempSync(join(tmpdir(), 'colofon-browser-prove-'));
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14).replace(/^(\d{8})(\d{6})$/, '$1-$2');
const lines = [];
const say = s => { lines.push(s); console.log(s); };
const kids = [];
const cleanup = () => { for (const k of kids) { try { k.kill('SIGKILL'); } catch {} } rmSync(dir, { recursive: true, force: true }); };
process.on('exit', cleanup);

// 1. A test plan with two heirs, and the kit of the second one.
const heirs = ['CBRTX7AUVEFDVW6WHUYME6TMSMX5UWAJPSYL5VS556ZLBLOV3GWLWQ37', 'CBRSDBTE4LJD4ZWQW4RROI4UGJ2ZNL4P42TNAFM3O7CDGZPLLKY5DST6'];
const planFile = join(dir, 'plan.json');
execFileSync(tree, ['plan', '--plan-id', '7', '--heirs', `6000:${heirs[0]},4000:${heirs[1]}`, '--out', planFile], { stdio: 'pipe' });
const plan = JSON.parse(readFileSync(planFile, 'utf8'));
execFileSync(tree, ['input', '--plan', planFile, '--heir', '1', '--out', join(dir, 'input.json')], { stdio: 'pipe' });
const input = JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8'));
const kitText = envelope(kitContents(plan, 1, input, { contract: 'CREGISTRY', network: 'testnet' }));

// 2. The app's dev server, and a headless Chromium with its debugging port open.
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5199', '--strictPort'], { cwd: app, stdio: 'ignore' }); kids.push(vite);
const browser = spawn(chromium, ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9333', `--user-data-dir=${join(dir, 'profile')}`, 'about:blank'], { stdio: 'ignore' }); kids.push(browser);
const until = async (fn, what, ms = 30000) => { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 300)); } };
await until(() => fetch('http://127.0.0.1:5199/app/scripts/browser-prove/index.html').then(r => r.ok), 'the dev server');
const page = await until(async () => (await (await fetch('http://127.0.0.1:9333/json')).json()).find(t => t.type === 'page'), 'Chromium');

// 3. Drive the page through the debugging protocol.
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
let id = 0; const waiting = new Map();
const pageLog = [];
ws.onmessage = m => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') pageLog.push('exception: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).split('\n')[0]);
  else if (d.method === 'Runtime.consoleAPICalled') pageLog.push('console: ' + d.params.args.map(a => a.value ?? a.description).join(' '));
  else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') pageLog.push('log: ' + d.params.entry.text + ' ' + (d.params.entry.url || ''));
};
const cdp = (method, params = {}) => new Promise(ok => { const n = ++id; waiting.set(n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async expression => (await cdp('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;

say(`Browser proof check, ${new Date().toISOString()}, ${(await cdp('Browser.getVersion')).result.product}`);
say(`plan 7, heir 1 (4000 bps), root ${plan.root}`);
await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Log.enable');
await cdp('Page.navigate', { url: `http://127.0.0.1:5199/app/scripts/browser-prove/index.html#${encodeURIComponent(kitText)}` });
const raw = await until(() => evaluate(`document.getElementById('out')?.textContent`).then(t => t && t !== 'running' ? t : ''), 'the proof', Number(process.env.WAIT_MS || 300000)).catch(e => { say('page log: ' + (pageLog.join(' | ') || '(empty)')); throw e; });
const got = JSON.parse(raw);
if (!got.ok) say('page log: ' + pageLog.join(' | '));
say(`result: ${JSON.stringify({ ...got, root: undefined, recipientHash: undefined, nullifier: undefined })}`);

const checks = [
  ['proof built and verified in the browser', got.ok === true],
  ['plan id is 7', got.planId === '7'],
  ['share is 4000 bps', got.bps === 4000],
  ['root matches the heir list', got.root === BigInt(plan.root).toString()],
  ['the secret is in none of the output', !raw.includes(input.secret)],
];
say('');
let failed = 0;
for (const [name, ok] of checks) { say(`${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failed++; }
if (got.ok) say(`proof time in the browser: ${(got.ms / 1000).toFixed(1)} s (stages: ${got.stages.join(' > ')})`);
else say(`error: ${got.error}`);
writeFileSync(join(root, `docs/evidence/browser-prove-${stamp}.txt`), lines.join('\n') + '\n');
process.exit(failed ? 1 : 0);
