import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertSafeTarget, readLiveUrl } from '../../tools/test-real-backend.mjs';

const script = fileURLToPath(new URL('../../tools/test-real-backend.mjs', import.meta.url));
const live = readLiveUrl();
const liveId = /\/s\/([^/]+)\//.exec(live)[1];
const other = 'https://script.google.com/macros/s/AKfycbTESTmadeUpId0123456789/exec';

function run(args, env) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.TEST_URL;
  delete cleanEnv.ADMIN_TOKEN;
  return spawnSync(process.execPath, [script, ...args], { env: { ...cleanEnv, ...env }, encoding: 'utf8', timeout: 20000 });
}

test('live URL is parsed from Web.html', () => {
  assert.match(live, /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/);
});

test('assertSafeTarget refuses the live URL', () => {
  assert.throws(() => assertSafeTarget(live, live));
});

test('assertSafeTarget refuses http, other hosts and missing value', () => {
  assert.throws(() => assertSafeTarget(other.replace('https:', 'http:'), live));
  assert.throws(() => assertSafeTarget('https://example.com/macros/s/abc123/exec', live));
  assert.throws(() => assertSafeTarget('', live));
  assert.throws(() => assertSafeTarget(undefined, live));
});

test('assertSafeTarget accepts a different well-formed deployment URL', () => {
  assert.equal(assertSafeTarget(other, live), true);
});

test('--list exits 0 without network or env', () => {
  const r = run(['--list'], {});
  assert.equal(r.status, 0);
  assert.match(r.stdout, /T01/);
  assert.match(r.stdout, /T20/);
});

test('runner exits 2 with no env and with the live URL, printing no secrets', () => {
  const token = 'tok-should-never-print-123456789';
  const a = run([], {});
  const b = run([], { TEST_URL: live, ADMIN_TOKEN: token });
  const c = run([], { TEST_URL: other });
  assert.equal(a.status, 2);
  assert.equal(b.status, 2);
  assert.equal(c.status, 2);
  for (const r of [a, b, c]) {
    const out = r.stdout + r.stderr;
    assert.ok(!out.includes(liveId));
    assert.ok(!out.includes(token));
    assert.ok(!out.includes('AKfycbTESTmadeUpId'));
  }
});
