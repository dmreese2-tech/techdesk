// Fails if the JS palette in src/theme.jsx drifts from the Upstage tokens in
// src/upstage.css, or if any module declares its own palette again.
// Run: node tools/check-tokens.mjs
import { readFileSync, readdirSync } from 'node:fs';

const css = readFileSync('src/upstage.css', 'utf8');
const theme = readFileSync('src/theme.jsx', 'utf8');
const cssVar = (n) => css.match(new RegExp(`--${n}:\\s*(#[0-9A-Fa-f]{6})`))?.[1]?.toUpperCase();
const jsKey = (k) => theme.match(new RegExp(`^\\s*${k}:\\s*'(#[0-9A-Fa-f]{6})'`, 'm'))?.[1]?.toUpperCase();

// theme.jsx key -> css custom property
const pairs = {
  void: 'bg', panel: 'bg-raised', card: 'surface', cardHover: 'surface-hover',
  line: 'border', lineBright: 'border-strong', textPrimary: 'text', textMuted: 'text-muted',
  textFaint: 'text-faint', textSubtle: 'text-subtle', amber: 'accent', signal: 'signal',
  blueprint: 'blueprint', red: 'danger',
};
let bad = 0;
for (const [k, v] of Object.entries(pairs)) {
  const a = jsKey(k), b = cssVar(v);
  if (!a || !b || a !== b) { console.error(`DRIFT  COLOR.${k}=${a}  --${v}=${b}`); bad++; }
}
for (const f of readdirSync('src').filter((f) => f.endsWith('.jsx') && f !== 'theme.jsx')) {
  if (/^\s*(export\s+)?const COLOR\s*=\s*\{/m.test(readFileSync(`src/${f}`, 'utf8'))) {
    console.error(`LOCAL PALETTE  src/${f} declares its own COLOR — import it from theme.jsx`); bad++;
  }
}
if (/fonts\.googleapis\.com/.test(theme)) { console.error('theme.jsx imports Google Fonts — fonts are self-hosted'); bad++; }
if (bad) process.exit(1);
console.log('tokens ok');
