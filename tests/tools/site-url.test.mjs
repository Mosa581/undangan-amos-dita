import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSiteUrl, applySiteUrl, buildSeoBlock, main, PLACEHOLDER_ORIGIN } from '../../tools/apply-site-url.mjs';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const html = readFileSync(resolve(ROOT, 'Web.html'), 'utf8');
const cfg = JSON.parse(readFileSync(resolve(ROOT, 'site.config.json'), 'utf8'));
test('validateSiteUrl menerima domain valid', () => {
  assert.equal(validateSiteUrl('https://example.com'), 'https://example.com');
  assert.equal(validateSiteUrl('https://amos-dita.example'), 'https://amos-dita.example');
});
test('validateSiteUrl menolak input tidak valid', () => {
  const bad = ['https://' + 'Amos&Dita' + '.com', 'https://a b.com', 'http://example.com', 'https://example.com/path', 'https://example.com/',
    'https://example.com ', 'https://exa_mple.com', 'https://.example.com', 'https://example..com', 'https://-ex.com', 'https://ex-.com',
    'https://localhost', 'https://example.com:8080', 'https://u@example.com', '', 'garbage', 'https://example.123'];
  for (const b of bad) assert.throws(() => validateSiteUrl(b), undefined, JSON.stringify(b));
});
test('applySiteUrl idempoten dan hanya mengubah wilayah bertanda', () => {
  const once = applySiteUrl(html, 'https://example.com');
  assert.equal(applySiteUrl(once, 'https://example.com'), once);
  const strip = (s) => s.replace(/<!-- SEO:BEGIN[\s\S]*?<!-- SEO:END -->/, '').replace(/\/\/ SITE_URL:BEGIN[\s\S]*?\/\/ SITE_URL:END/, '');
  assert.equal(strip(once), strip(html));
});
test('siteUrl valid menghasilkan URL absolut dari siteUrl saja', () => {
  const out = applySiteUrl(html, 'https://example.com');
  for (const s of ['<link rel="canonical" href="https://example.com/Web.html">', 'property="og:url" content="https://example.com/Web.html"',
    'property="og:image" content="https://example.com/assets/img/og-cover.jpg"', 'name="twitter:image" content="https://example.com/assets/img/og-cover.jpg"', "const SITE_URL = 'https://example.com';"])
    assert.ok(out.includes(s), s);
  assert.ok(!out.includes('.invalid'));
});
test('siteUrl kosong memakai placeholder .invalid dan mode produksi gagal', () => {
  const out = applySiteUrl(html, '');
  assert.ok(out.includes(PLACEHOLDER_ORIGIN + '/Web.html'));
  assert.ok(buildSeoBlock(PLACEHOLDER_ORIGIN).join('').includes('.invalid'));
  const w = console.warn, e = console.error; console.warn = () => {}; console.error = () => {};
  try {
    if (!cfg.siteUrl) assert.equal(main(['--check', '--production']), 1);
    assert.equal(main(['--check']), 0);
  } finally { console.warn = w; console.error = e; }
});
test('Web.html sinkron dengan site.config.json', () => {
  assert.equal(applySiteUrl(html, (cfg.siteUrl || '').trim()), html);
});
test('domain ditolak tidak muncul di file teks repo', () => {
  const pat = new RegExp('amos' + '&' + 'dita' + '\\.com', 'i');
  const hits = [];
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      if (['node_modules', '.agents', '.git'].includes(n)) continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(html|mjs|js|json|md|css|txt|example|gs)$/i.test(n) && pat.test(readFileSync(p, 'utf8'))) hits.push(p);
    }
  };
  walk(ROOT);
  assert.deepEqual(hits, []);
});
