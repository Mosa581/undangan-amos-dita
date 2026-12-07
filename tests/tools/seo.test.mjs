import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const html = readFileSync(resolve(ROOT, 'Web.html'), 'utf8');
const cfg = JSON.parse(readFileSync(resolve(ROOT, 'site.config.json'), 'utf8'));
const origin = cfg.siteUrl || 'https://site-url-not-set.invalid';
const meta = (attr, key) => (html.match(new RegExp('<meta ' + attr + '="' + key + '" content="([^"]*)"')) || [])[1];
test('og-cover.jpg adalah JPEG 1200x630 di bawah 300 KB', () => {
  const p = resolve(ROOT, 'assets/img/og-cover.jpg');
  const b = readFileSync(p);
  assert.ok(b.length < 300000, 'ukuran ' + b.length);
  assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8);
  let i = 2, dim = null;
  while (i < b.length) {
    assert.equal(b[i], 0xff);
    const m = b[i + 1];
    const len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { dim = [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; break; }
    i += 2 + len;
  }
  assert.deepEqual(dim, [1200, 630]);
  assert.ok(statSync(p).size === b.length);
});
test('metadata kanonis dan Open Graph absolut dari siteUrl', () => {
  assert.equal((html.match(/<link rel="canonical" href="([^"]*)"/) || [])[1], origin + '/Web.html');
  assert.equal(meta('property', 'og:url'), origin + '/Web.html');
  assert.equal(meta('property', 'og:image'), origin + '/assets/img/og-cover.jpg');
  assert.equal(meta('name', 'twitter:image'), origin + '/assets/img/og-cover.jpg');
  for (const u of [meta('property', 'og:url'), meta('property', 'og:image')]) assert.match(u, /^https:\/\//);
  assert.equal(meta('property', 'og:image:width'), '1200');
  assert.equal(meta('property', 'og:image:height'), '630');
  assert.equal(meta('property', 'og:image:type'), 'image/jpeg');
  assert.ok(meta('property', 'og:image:alt').length > 10);
  assert.equal(meta('name', 'twitter:card'), 'summary_large_image');
});
