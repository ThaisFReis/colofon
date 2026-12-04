import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('..', import.meta.url));
const build = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--ssr', 'src/main.tsx', '--outDir', '.qa'], {
  cwd, stdio: 'inherit', env: { ...process.env, COLOFON_PREVIEW: '1' }
});
if (build.status) process.exit(build.status);
const checks = spawnSync(process.execPath, ['--test', 'test/screens.test.mjs'], { cwd, stdio: 'inherit' });
process.exit(checks.status ?? 1);
