import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The smallest text in the app is 12 pixels, which reads on a phone. This
// keeps a 9 or 10 from coming back. Two things are left out on purpose: SVG
// text, which scales with its drawing, and the one decorative glyph in the
// availability calendar, which screen readers skip.
const ALLOWED = ["fontSize: 10, lineHeight: '10px', height: 10"];

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(join(dir, d.name)) : /\.(js|jsx)$/.test(d.name) ? [join(dir, d.name)] : []
  );
}

test('no text is set smaller than 12 pixels', () => {
  const small = [];
  for (const f of files(join(process.cwd(), 'src'))) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/fontSize: ?(\d+(?:\.\d+)?)(?![\d.])/g)) {
        if (Number(m[1]) < 12 && !ALLOWED.some((a) => line.includes(a))) small.push(`${f}:${i + 1} fontSize ${m[1]}`);
      }
    });
  }
  assert.deepEqual(small, []);
});
