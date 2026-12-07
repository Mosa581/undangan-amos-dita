import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hashToken, generateToken } from '../../tools/hash-admin-token.mjs';

const src = readFileSync(fileURLToPath(new URL('../../backend/apps-script/Code.gs', import.meta.url)), 'utf8');
const tool = fileURLToPath(new URL('../../tools/hash-admin-token.mjs', import.meta.url));

function codeGsHash(s) {
  const ctx = vm.createContext({
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (a, x) => crypto.createHash('sha256').update(x).digest(),
      // Apps Script keeps '=' padding for web-safe base64
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
    }
  });
  vm.runInContext(src, ctx);
  return ctx.hashKey_(s);
}

test('tool hash equals Code.gs hashKey_ for a known string', () => {
  const t = 'known-test-token-0123456789-abcdefghij';
  assert.equal(hashToken(t), codeGsHash(t));
  assert.equal(hashToken('abc'), 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0=');
});

test('CLI reads env, prints hash only, rejects short tokens and never takes argv', () => {
  const t = 'cli-test-token-0123456789-abcdefghijklm';
  const r = spawnSync(process.execPath, [tool], { env: { ...process.env, ADMIN_TOKEN_PLAIN: t }, encoding: 'utf8' });
  assert.equal(r.status, 0);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines[0], hashToken(t));
  assert.ok(lines[1].startsWith('ADMIN_TOKEN_HASHES={"'));
  assert.ok(!r.stdout.includes(t));
  const short = spawnSync(process.execPath, [tool], { env: { ...process.env, ADMIN_TOKEN_PLAIN: 'short' }, encoding: 'utf8' });
  assert.equal(short.status, 1);
});

test('generate prints one random 40-char token', () => {
  const a = generateToken();
  assert.match(a, /^[A-Za-z0-9]{40}$/);
  assert.notEqual(a, generateToken());
  const r = spawnSync(process.execPath, [tool, 'generate'], { encoding: 'utf8' });
  assert.match(r.stdout.trim(), /^[A-Za-z0-9]{40}$/);
});
