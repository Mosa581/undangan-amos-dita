// Satu sumber SITE_URL: baca site.config.json, lalu buat ulang blok SEO di Web.html.
// Pakai: node tools/apply-site-url.mjs [--check] [--production]
//   (tanpa flag)   tulis ulang Web.html
//   --check        tidak menulis; exit 1 jika Web.html tidak sinkron dengan site.config.json
//   --production   exit 1 jika siteUrl kosong/placeholder (.invalid)
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PLACEHOLDER_ORIGIN = 'https://site-url-not-set.invalid';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SEO_RE = /([ \t]*)<!-- SEO:BEGIN[\s\S]*?<!-- SEO:END -->/;
const SITE_RE = /([ \t]*)\/\/ SITE_URL:BEGIN[\s\S]*?\/\/ SITE_URL:END/;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

// Mengembalikan origin (tanpa slash akhir) atau melempar Error dengan pesan jelas.
export function validateSiteUrl(value) {
  if (typeof value !== 'string' || !value) throw new Error('siteUrl kosong.');
  if (!/^https:\/\/[^/?#@:\s\\]+$/i.test(value)) {
    throw new Error('siteUrl harus berupa origin https saja, tanpa path, port, spasi, atau karakter lain: ' + JSON.stringify(value));
  }
  const host = value.slice('https://'.length).toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2) throw new Error('Hostname harus memiliki titik (mis. contoh.com).');
  for (const l of labels) {
    if (!LABEL_RE.test(l)) throw new Error('Hostname tidak valid (hanya huruf, angka, tanda hubung; tanpa & atau _): ' + host);
  }
  if (/^\d+$/.test(labels[labels.length - 1])) throw new Error('TLD tidak boleh hanya angka: ' + host);
  return 'https://' + host;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function buildSeoBlock(origin) {
  const title = 'The Wedding of Amos & Dita';
  const desc = 'Dengan sukacita kami mengundang Anda pada pernikahan kami, Sabtu 22 Mei 2027.';
  const alt = 'Kartu undangan Amos & Dita, 22 Mei 2027, Hutanamora, dengan bingkai emas tipis di atas latar gading.';
  const page = origin + '/Web.html';
  const img = origin + '/assets/img/og-cover.jpg';
  return [
    '<!-- SEO:BEGIN (dibuat oleh tools/apply-site-url.mjs dari site.config.json; jangan edit manual) -->',
    `<link rel="canonical" href="${esc(page)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="id_ID">',
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    '<meta property="og:site_name" content="Amos &amp; Dita">',
    `<meta property="og:url" content="${esc(page)}">`,
    `<meta property="og:image" content="${esc(img)}">`,
    '<meta property="og:image:type" content="image/jpeg">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${esc(alt)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<meta name="twitter:image" content="${esc(img)}">`,
    `<meta name="twitter:image:alt" content="${esc(alt)}">`,
    '<!-- SEO:END -->'
  ];
}

// siteUrl kosong -> placeholder .invalid untuk metadata, tetapi const SITE_URL tetap ''.
export function applySiteUrl(html, siteUrl) {
  const empty = !siteUrl;
  const origin = empty ? PLACEHOLDER_ORIGIN : validateSiteUrl(siteUrl);
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  if (!SEO_RE.test(html) || !SITE_RE.test(html)) throw new Error('Penanda SEO:BEGIN/END atau SITE_URL:BEGIN/END tidak ditemukan di Web.html.');
  let out = html.replace(SEO_RE, (_m, ind) => buildSeoBlock(origin).map((l) => ind + l).join(eol));
  out = out.replace(SITE_RE, (_m, ind) => [
    '// SITE_URL:BEGIN',
    `const SITE_URL = '${empty ? '' : origin}';`,
    '// SITE_URL:END'
  ].map((l) => ind + l).join(eol));
  return out;
}

export function main(argv = process.argv.slice(2), root = ROOT) {
  const check = argv.includes('--check');
  const production = argv.includes('--production');
  const cfg = JSON.parse(readFileSync(resolve(root, 'site.config.json'), 'utf8'));
  const siteUrl = (cfg.siteUrl || '').trim();
  let out;
  try {
    out = applySiteUrl(readFileSync(resolve(root, 'Web.html'), 'utf8'), siteUrl);
  } catch (e) {
    console.error('ERROR: ' + e.message);
    return 1;
  }
  if (!siteUrl) console.warn('WARNING: SITE_URL belum diatur. Isi "siteUrl" di site.config.json dengan domain https yang valid.');
  if (production && (!siteUrl || out.includes('.invalid'))) {
    console.error('ERROR: mode produksi ditolak: siteUrl kosong atau masih placeholder (.invalid).');
    return 1;
  }
  const current = readFileSync(resolve(root, 'Web.html'), 'utf8');
  if (check) {
    if (current !== out) { console.error('ERROR: Web.html tidak sinkron dengan site.config.json. Jalankan: npm run build:seo'); return 1; }
    console.log('OK: Web.html sinkron dengan site.config.json.');
    return 0;
  }
  if (current !== out) writeFileSync(resolve(root, 'Web.html'), out);
  console.log('Web.html diperbarui dari site.config.json' + (siteUrl ? ' (' + siteUrl + ')' : ' (placeholder)'));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
