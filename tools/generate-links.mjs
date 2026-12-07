#!/usr/bin/env node
// Generate personalized invitation links and WhatsApp share links from a CSV.
// Usage: node tools/generate-links.mjs guests.csv --base-url https://example.com/Web.html [--out links.csv]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => {
    const o = {};
    head.forEach((h, i) => { o[h] = (r[i] || '').trim(); });
    return o;
  });
}

export function toCSV(rows, columns) {
  const esc = (v) => {
    v = String(v ?? '');
    return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n') + '\n';
}

export function inviteLink(baseUrl, name) {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}to=${encodeURIComponent(name)}`;
}

export function normalizePhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '62' + d.slice(1);
  return d;
}

export function whatsappMessage(name, link) {
  return `Kepada Yth. ${name},\n\nDengan penuh sukacita, kami mengundang Anda untuk hadir di hari pernikahan kami. Detail undangan dapat dilihat melalui tautan berikut:\n${link}\n\nMerupakan kehormatan bagi kami bila Anda berkenan hadir dan memberikan doa restu. Terima kasih.`;
}

export function buildRows(guests, baseUrl) {
  return guests
    .filter((g) => g.name)
    .map((g) => {
      const link = inviteLink(baseUrl, g.name);
      const phone = normalizePhone(g.phone);
      return {
        name: g.name,
        category: g.category || '',
        phone,
        link,
        whatsapp: phone ? `https://wa.me/${phone}?text=${encodeURIComponent(whatsappMessage(g.name, link))}` : ''
      };
    });
}

export function parseArgs(argv) {
  const o = { input: '', baseUrl: '', out: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base-url') o.baseUrl = argv[++i] || '';
    else if (argv[i] === '--out') o.out = argv[++i] || '';
    else if (!o.input) o.input = argv[i];
  }
  return o;
}

export function main(argv) {
  const a = parseArgs(argv);
  if (!a.input || !a.baseUrl) {
    console.error('Usage: node tools/generate-links.mjs <guests.csv> --base-url <url> [--out links.csv]');
    return 1;
  }
  const rows = buildRows(parseCSV(readFileSync(a.input, 'utf8')), a.baseUrl);
  const csv = toCSV(rows, ['name', 'category', 'phone', 'link', 'whatsapp']);
  if (a.out) {
    writeFileSync(a.out, csv, 'utf8');
    console.log(`Wrote ${rows.length} links to ${a.out}`);
  } else {
    process.stdout.write(csv);
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
