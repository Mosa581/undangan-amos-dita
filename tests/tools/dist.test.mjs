import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildDist, parseArgs } from '../../tools/build-dist.mjs';
const script = fileURLToPath(new URL('../../tools/build-dist.mjs', import.meta.url));
const tmp = () => join(mkdtempSync(join(tmpdir(), 'dist-test-')), 'out');
test('parseArgs reads flags and rejects unknown ones', () => {
  assert.deepEqual(parseArgs([]), { withAdmin: false, out: 'dist', allowPlaceholder: false });
  assert.deepEqual(parseArgs(['--with-admin', '--out', 'x', '--allow-placeholder']), { withAdmin: true, out: 'x', allowPlaceholder: true });
  assert.throws(() => parseArgs(['--bogus']));
});
test('dist contains only publishable files and never the forbidden ones', () => {
  const out = tmp();
  const r = buildDist({ out, withAdmin: false, allowPlaceholder: true });
  for (const need of ['Web.html', 'dispo.html', 'assets/css/tailwind.css', 'assets/img/og-cover.jpg', 'assets/music/a-thousand-years.mp3']) assert.ok(r.files.includes(need), need);
  assert.ok(!r.files.includes('admin.html'));
  assert.ok(!r.files.some((f) => /^(Referensi\.html|\.agents|backend|tests|tools|node_modules|src)(\/|$)|site\.config|package|README/.test(f)), r.files.join(','));
  const withAdmin = buildDist({ out, withAdmin: true, allowPlaceholder: true });
  assert.ok(withAdmin.files.includes('admin.html'));
});
test('production mode refuses while siteUrl is empty', () => {
  const out = tmp();
  assert.throws(() => buildDist({ out, withAdmin: false, allowPlaceholder: false }), /check:prod/);
  assert.ok(!existsSync(out));
});
test('refuses to overwrite a foreign non-empty folder and the project folder', () => {
  const out = tmp();
  buildDist({ out, withAdmin: false, allowPlaceholder: true });
  const foreign = join(mkdtempSync(join(tmpdir(), 'dist-foreign-')));
  writeFileSync(join(foreign, 'keep.txt'), 'x');
  assert.throws(() => buildDist({ out: foreign, withAdmin: false, allowPlaceholder: true }), /bukan hasil tool/);
  assert.deepEqual(readdirSync(foreign), ['keep.txt']);
  assert.throws(() => buildDist({ out: '.', withAdmin: false, allowPlaceholder: true }));
});
test('CLI exits 1 in production mode with an empty siteUrl', () => {
  const r = spawnSync(process.execPath, [script, '--out', tmp()], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /GAGAL/);
});
