#!/usr/bin/env node
// Build a clean upload folder (default ./dist) that contains ONLY what may be published.
// Usage: node tools/build-dist.mjs [--with-admin] [--out <dir>] [--allow-placeholder]
//   --with-admin         also copy admin.html (default: left out, open it from a local copy)
//   --out <dir>          output folder (default dist). Existing non-empty folders are only
//                        replaced when they carry the marker file written by this tool.
//   --allow-placeholder  skip the production check (siteUrl). Only for dry runs, never to publish.
// Run `npm run build:css` and `npm run build:seo` first. Uploading dist/ instead of the project
// folder keeps Referensi.html, .agents, backend, tests, tools, node_modules, src and config out.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = '.invitation-dist';
const FILES = ['Web.html', 'dispo.html'];
const ASSET_DIRS = ['assets/css', 'assets/music', 'assets/img'];
const SKIP_NAMES = new Set(['README.txt']);
const FORBIDDEN = ['Referensi.html', '.agents', 'backend', 'tests', 'tools', 'node_modules', 'src', 'package.json', 'package-lock.json',
  'serve.json', 'site.config.json', 'tailwind.config.js', '.gitignore', 'README.md'];

export function parseArgs(argv) {
  const o = { withAdmin: false, out: 'dist', allowPlaceholder: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--with-admin') o.withAdmin = true;
    else if (argv[i] === '--allow-placeholder') o.allowPlaceholder = true;
    else if (argv[i] === '--out') o.out = argv[++i] || '';
    else throw new Error('Argumen tidak dikenal: ' + argv[i]);
  }
  if (!o.out) throw new Error('--out membutuhkan folder.');
  return o;
}

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

// Returns { out, files, warnings }. Throws on any refusal.
export function buildDist(opts) {
  const out = resolve(ROOT, opts.out);
  if (out === ROOT || ROOT.startsWith(out + sep)) throw new Error('Folder output tidak boleh folder proyek atau induknya.');
  if (!opts.allowPlaceholder) {
    const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'apply-site-url.mjs'), '--check', '--production'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('npm run check:prod gagal. Isi siteUrl di site.config.json lalu jalankan npm run build:seo. ' + (r.stderr || '').trim());
  }
  if (existsSync(out) && readdirSync(out).length > 0) {
    if (!existsSync(join(out, MARKER))) throw new Error('Folder output sudah ada dan bukan hasil tool ini: ' + out);
    rmSync(out, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
  const names = [...FILES, ...(opts.withAdmin ? ['admin.html'] : [])];
  for (const f of names) {
    if (!existsSync(join(ROOT, f))) throw new Error('File tidak ditemukan: ' + f);
    cpSync(join(ROOT, f), join(out, f));
  }
  for (const d of ASSET_DIRS) {
    const src = join(ROOT, d);
    if (!existsSync(src)) throw new Error('Folder tidak ditemukan: ' + d);
    cpSync(src, join(out, d), { recursive: true, filter: (s) => !SKIP_NAMES.has(s.split(sep).pop()) });
  }
  writeFileSync(join(out, MARKER), 'dibuat oleh tools/build-dist.mjs\n');

  const files = listFiles(out).map((p) => relative(out, p).split(sep).join('/')).filter((p) => p !== MARKER).sort();
  const bad = files.filter((p) => FORBIDDEN.some((n) => p === n || p.startsWith(n + '/')));
  if (bad.length) throw new Error('File terlarang masuk ke dist: ' + bad.join(', '));
  for (const need of ['Web.html', 'dispo.html', 'assets/css/tailwind.css', 'assets/img/og-cover.jpg', 'assets/music/a-thousand-years.mp3']) {
    if (!files.includes(need)) throw new Error('File wajib tidak ada di dist: ' + need);
  }

  const web = readFileSync(join(out, 'Web.html'), 'utf8');
  const warnings = [];
  const count = (re) => (web.match(re) || []).length;
  if (count(/images\.unsplash\.com/g)) warnings.push('Web.html masih memuat ' + count(/images\.unsplash\.com/g) + ' URL foto Unsplash (placeholder).');
  if (count(/menyusul/gi)) warnings.push('Web.html masih memuat ' + count(/menyusul/gi) + ' teks "menyusul" (placeholder).');
  if (/site-url-not-set\.invalid/.test(web)) warnings.push('Web.html masih memakai site-url-not-set.invalid (metadata SEO).');
  if (/AKfycbxXO0BZ4TQODSvn5Y/.test(web)) warnings.push('APPS_SCRIPT_URL di Web.html adalah URL yang sama dengan deployment lama: pastikan sudah menjalankan Code.gs terbaru.');
  return { out, files, warnings };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const r = buildDist(parseArgs(process.argv.slice(2)));
    console.log('Folder siap unggah: ' + r.out);
    for (const f of r.files) console.log('  ' + f);
    for (const w of r.warnings) console.log('PERINGATAN: ' + w);
  } catch (err) {
    console.error('GAGAL: ' + err.message);
    process.exitCode = 1;
  }
}
