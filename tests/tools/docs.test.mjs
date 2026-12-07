import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');
const readme = read('README.md');
const contract = read('backend/CONTRACT.md');
const code = read('backend/apps-script/Code.gs');
const props = read('backend/apps-script/script-properties.example');
const scripts = JSON.parse(read('package.json')).scripts;
const BAD = 'Amos' + '&' + 'Dita';

test('README mentions every required npm script that exists', () => {
  for (const s of ['build:css', 'build:seo', 'check:prod', 'build:og', 'test']) {
    assert.ok(scripts[s], 'package.json lacks ' + s);
    assert.ok(readme.includes('npm run ' + s) || (s === 'test' && readme.includes('npm test')), 'README lacks ' + s);
  }
});

test('CONTRACT lists every gift_* action found in Code.gs', () => {
  const actions = new Set([...code.matchAll(/'(gift_[a-z]+)'/g)].map((m) => m[1]));
  for (const a of ['gift_submit', 'gift_list', 'gift_status', 'gift_proof']) assert.ok(actions.has(a), 'Code.gs lacks ' + a);
  for (const a of actions) assert.ok(contract.includes('`' + a + '`') || contract.includes('"' + a + '"'), 'CONTRACT lacks ' + a);
});

test('script-properties.example lists every Script Property Code.gs uses, with no values', () => {
  const names = new Set([...code.matchAll(/(?:getProperty|setProperty)\('([A-Z_]+)'/g)].map((m) => m[1]));
  assert.ok(names.size >= 4);
  for (const n of names) assert.match(props, new RegExp('^' + n + '=\\s*$', 'm'), n + ' missing or has a value');
  for (const line of props.split(/\r?\n/)) {
    if (/^\s*#/.test(line) || !line.trim()) continue;
    assert.match(line, /^[A-Z_]+=$/, 'value found: ' + line.split('=')[0]);
  }
});

test('docs never contain the rejected domain or the old placeholder', () => {
  for (const p of ['README.md', 'backend/CONTRACT.md', 'backend/apps-script/README.md', 'backend/apps-script/script-properties.example', 'assets/img/README.txt']) {
    const t = read(p);
    assert.ok(!t.includes(BAD), p);
    assert.ok(!t.includes('GANTI-DOMAIN-ANDA'), p);
  }
});
test('PRIVACY-RETENTION.md exists and documents the purge', () => {
  const t = read('backend/PRIVACY-RETENTION.md');
  assert.ok(t.includes('GIFT_PROOF_RETENTION_DAYS'));
  assert.ok(t.includes('gift_purge'));
  assert.ok(!t.includes(BAD));
});
