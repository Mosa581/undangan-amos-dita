import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => readFileSync(resolve(ROOT, f), 'utf8');
// Pola dibuat dari potongan agar file tes ini tidak cocok dengan dirinya sendiri.
const PATTERN = new RegExp([
  'live' + '\\s*stream', 'live' + 'stream', 'siaran' + ' langsung', 'youtube\\.com\\/' + 'live', 'zoom' + '\\.us', 'STREAM' + '_URL', 'LIVE' + '_URL'
].join('|'), 'i');
test('tidak ada fitur live streaming di Web.html, konfigurasi, dan dokumen', () => {
  for (const f of ['Web.html', 'tailwind.config.js', 'src/input.css', 'README.md', 'backend/CONTRACT.md']) {
    const m = read(f).match(PATTERN);
    assert.equal(m, null, f + ' memuat: ' + (m && m[0]));
  }
});
test('Web.html tidak merujuk Referensi', () => {
  assert.ok(!/Referensi\.html/i.test(read('Web.html')));
});
test('dispo.html: noindex, no-referrer, cek res.ok, dan pilihan galeri (tanpa capture)', () => {
  const d = read('dispo.html');
  assert.match(d, /<meta name="robots" content="noindex, nofollow"/);
  assert.match(d, /<meta name="referrer" content="no-referrer"/);
  assert.ok(!/capture\s*=/.test(d), 'input file tidak boleh mengunci ke kamera');
  assert.match(d, /id="cam-input" type="file" accept="image\/\*"/);
  assert.equal((d.match(/if \(!res\.ok\)/g) || []).length, 2, 'GET galeri dan POST unggah memeriksa res.ok');
  assert.match(d, /isHttpsUrl\(p\.url\)/);
  assert.match(d, /CAM_SCRIPT_URL = "https:\/\/script\.google\.com\/macros\/s\//);
});