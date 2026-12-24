// Bundles each tests/*.test.mjs with esbuild (so the real .jsx helpers import
// cleanly under Node) and runs it. Run: node tools/run-tests.mjs
import { build } from 'esbuild';
import { readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

// Tests never reach a real Supabase project: every import of
// supabaseClient.js gets the in-memory stand-in in tests/fakes.
const fakeSupabase = {
  name: 'fake-supabase',
  setup(b) {
    b.onResolve({ filter: /(^|\/)supabaseClient\.js$/ }, () => ({ path: resolve('tests/fakes/supabaseClient.js') }));
  },
};

const out = mkdtempSync(join(tmpdir(), 'techdesk-tests-'));
let failed = 0;
for (const f of readdirSync('tests').filter((f) => f.endsWith('.test.mjs'))) {
  const outfile = join(out, f.replace('.mjs', '.cjs'));
  await build({
    entryPoints: [join('tests', f)], bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'error', plugins: [fakeSupabase],
    loader: { '.jsx': 'jsx', '.js': 'jsx', '.png': 'dataurl', '.svg': 'dataurl', '.woff2': 'dataurl' },
    define: { 'import.meta.env': '{}' },
    // The app's JSX uses React's automatic runtime (as Vite does), so files
    // need no React import.
    jsx: 'automatic',
  });
  const r = spawnSync(process.execPath, [outfile], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
