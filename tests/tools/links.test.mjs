import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseCSV, toCSV, inviteLink, normalizePhone, whatsappMessage, buildRows, parseArgs } from '../../tools/generate-links.mjs';

test('parseCSV handles quotes, BOM, CRLF and blank lines', () => {
  const rows = parseCSV('\uFEFFName,Phone\r\n"Doe, Jane",0812\r\n\r\nJohn,\r\n');
  assert.deepEqual(rows, [{ name: 'Doe, Jane', phone: '0812' }, { name: 'John', phone: '' }]);
});

test('inviteLink encodes the name', () => {
  assert.equal(inviteLink('https://x.test/Web.html', 'A & B/C'), 'https://x.test/Web.html?to=A%20%26%20B%2FC');
  assert.equal(inviteLink('https://x.test/Web.html?v=1', 'Ana'), 'https://x.test/Web.html?v=1&to=Ana');
});

test('normalizePhone converts to international digits', () => {
  assert.equal(normalizePhone('0812-0000-0001'), '6281200000001');
  assert.equal(normalizePhone('+62 812 0000 0002'), '6281200000002');
  assert.equal(normalizePhone('0062812'), '62812');
  assert.equal(normalizePhone(''), '');
});

test('buildRows creates wa.me links only when a phone exists', () => {
  const rows = buildRows([{ name: 'Tamu Satu', phone: '0812', category: 'teman' }, { name: 'Tamu Dua' }, { name: '' }], 'https://x.test/Web.html');
  assert.equal(rows.length, 2);
  assert.ok(rows[0].whatsapp.startsWith('https://wa.me/62812?text='));
  const text = decodeURIComponent(rows[0].whatsapp.split('text=')[1]);
  assert.equal(text, whatsappMessage('Tamu Satu', rows[0].link));
  assert.match(text, /Kepada Yth\. Tamu Satu/);
  assert.equal(rows[1].whatsapp, '');
});

test('toCSV escapes cells', () => {
  assert.equal(toCSV([{ a: 'x,"y"', b: 1 }], ['a', 'b']), 'a,b\n"x,""y""",1\n');
});

test('parseArgs reads flags', () => {
  assert.deepEqual(parseArgs(['g.csv', '--base-url', 'https://x', '--out', 'o.csv']), { input: 'g.csv', baseUrl: 'https://x', out: 'o.csv' });
});

test('sample CSV contains only fake guests and builds', () => {
  const csv = readFileSync(fileURLToPath(new URL('../../tools/guests.sample.csv', import.meta.url)), 'utf8');
  const rows = buildRows(parseCSV(csv), 'https://x.test/Web.html');
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => /Contoh|Palsu/.test(r.name)));
});
