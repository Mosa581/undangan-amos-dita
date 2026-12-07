import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../Web.html', import.meta.url), 'utf8');
const block = html.match(/const EVENTS = \[([\s\S]*?)\n\s*\];/);
const lines = block ? block[1].split('\n').filter(l => /title:\s*'/.test(l)) : [];
const field = (line, key) => {
  const m = line.match(new RegExp(key + ":\\s*(null|'([^']*)')"));
  return m ? (m[1] === 'null' ? null : m[2]) : undefined;
};
const byTitle = (name) => lines.find(l => l.includes("title: '" + name));

test('EVENTS block has three events', () => {
  assert.ok(block, 'EVENTS block found');
  assert.equal(lines.length, 3);
});

test('Martumpol end is null (pending confirmation)', () => {
  assert.equal(field(byTitle('Martumpol'), 'end'), null);
  assert.equal(field(byTitle('Martumpol'), 'start'), '2027-05-08T10:00:00+07:00');
});

test('Pemberkatan and Resepsi end at 20:00+07:00 (13:00Z)', () => {
  for (const name of ['Pemberkatan', 'Resepsi']) {
    const end = field(byTitle(name), 'end');
    assert.equal(end, '2027-05-22T20:00:00+07:00');
    assert.equal(new Date(end).toISOString(), '2027-05-22T13:00:00.000Z');
  }
});

test('no event ends at 20:00 on 2027-05-08', () => {
  for (const l of lines) {
    const end = field(l, 'end');
    assert.ok(!(typeof end === 'string' && end.startsWith('2027-05-08') && end.includes('T20:00')), l);
  }
});
