// Tests for backend/apps-script/Code.gs using mocked Google services.
// NOT run on real Google infrastructure.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hashToken } from '../../tools/hash-admin-token.mjs';

const src = readFileSync(fileURLToPath(new URL('../../backend/apps-script/Code.gs', import.meta.url)), 'utf8');
const HEADERS = ['Timestamp', 'Name', 'Attendance', 'Guests', 'Message', 'Status', 'Key'];
const TOKEN = 'test-token-not-real';

let rows, cache, props, ctx;

function makeSheet() {
  return {
    getLastRow: () => rows.length,
    appendRow: (r) => { rows.push(r.slice()); },
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => rows.slice(r - 1, r - 1 + nr).map((x) => x.slice(c - 1, c - 1 + nc)),
      getValue: () => rows[r - 1][c - 1],
      setValue: (v) => { rows[r - 1][c - 1] = v; },
      setValues: (vs) => { vs.forEach((v, i) => { rows[r - 1 + i] = v.slice(); }); }
    })
  };
}

function load() {
  const sheet = makeSheet();
  ctx = vm.createContext({
    JSON, Date, Math, Number, String, parseInt, isNaN, isFinite, Object, Array,
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (t) => ({ text: t, setMimeType() { return this; } })
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put: (k, v) => { cache.set(k, v); }
      })
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null }) },
    SpreadsheetApp: {
      getActive: () => ({ getSheetByName: () => sheet, insertSheet: () => sheet }),
      openById: () => ({ getSheetByName: () => sheet, insertSheet: () => sheet })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (a, s) => crypto.createHash('sha256').update(typeof s === 'string' ? s : Buffer.from(s)).digest(),
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      sleep: () => {}
    }
  });
  vm.runInContext(src, ctx);
}

beforeEach(() => {
  rows = [HEADERS.slice()];
  cache = new Map();
  props = { ADMIN_TOKEN: TOKEN };
  load();
});

const post = (obj) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(obj) } }).text);
const get = (p = {}) => JSON.parse(ctx.doGet({ parameter: p }).text);
const rsvp = (o = {}) => ({ name: 'Budi Contoh', attendance: 'hadir', guests: 2, message: 'Selamat', website: '', ...o });
const clearRate = () => cache.clear();

test('legacy POST body is accepted unchanged', () => {
  const r = post({ name: 'Budi Contoh', attendance: 'hadir', guests: 2, message: 'Selamat menempuh hidup baru', website: '' });
  assert.deepEqual(r, { ok: true, updated: false });
  assert.equal(rows.length, 2);
  assert.equal(rows[1][5], 'approved');
});

test('validation errors return Indonesian messages', () => {
  assert.equal(post(rsvp({ name: 'A' })).ok, false);
  assert.equal(post(rsvp({ name: 'x'.repeat(81) })).ok, false);
  assert.equal(post(rsvp({ attendance: 'mungkin' })).ok, false);
  assert.equal(post(rsvp({ guests: 11 })).ok, false);
  assert.equal(post(rsvp({ guests: -1 })).ok, false);
  assert.equal(post(rsvp({ guests: 1.5 })).ok, false);
  const r = post(rsvp({ message: 'x'.repeat(501) }));
  assert.equal(r.ok, false);
  assert.match(r.error, /500/);
  assert.equal(rows.length, 1);
});

test('invalid JSON is rejected', () => {
  const r = JSON.parse(ctx.doPost({ postData: { contents: 'not json' } }).text);
  assert.equal(r.ok, false);
});

test('honeypot pretends success without writing', () => {
  const r = post(rsvp({ website: 'http://spam.example' }));
  assert.deepEqual(r, { ok: true, updated: false });
  assert.equal(rows.length, 1);
});

test('tidak_hadir forces guests to 0 and ragu is accepted', () => {
  post(rsvp({ attendance: 'tidak_hadir', guests: 5 }));
  assert.equal(rows[1][3], 0);
  post(rsvp({ name: 'Siti Contoh', attendance: 'ragu', guests: 1 }));
  assert.equal(rows[2][2], 'ragu');
});

test('formula characters are neutralized', () => {
  post(rsvp({ name: '=HYPERLINK("x")', message: '+1 @cmd' }));
  assert.equal(rows[1][1], "'=HYPERLINK(\"x\")");
  assert.equal(rows[1][4], "'+1 @cmd");
});

test('duplicate RSVP updates row by normalized name', () => {
  assert.equal(post(rsvp({ name: 'Budi  Contoh' })).updated, false);
  clearRate();
  const r = post(rsvp({ name: ' budi contoh ', attendance: 'tidak_hadir', message: 'Maaf' }));
  assert.deepEqual(r, { ok: true, updated: true });
  assert.equal(rows.length, 2);
  assert.equal(rows[1][2], 'tidak_hadir');
});

test('per-name rate limit blocks rapid repeats', () => {
  assert.equal(post(rsvp()).ok, true);
  const r = post(rsvp());
  assert.equal(r.ok, false);
  assert.match(r.error, /Terlalu cepat/);
});

test('global rate limit caps writes per minute', () => {
  for (let i = 0; i < 30; i++) assert.equal(post(rsvp({ name: 'Tamu Nomor ' + i })).ok, true);
  const r = post(rsvp({ name: 'Tamu Terakhir' }));
  assert.equal(r.ok, false);
  assert.match(r.error, /sibuk/);
});

test('GET returns newest first, meta, and excludes hidden rows', () => {
  for (const n of ['Aa Satu', 'Bb Dua', 'Cc Tiga']) post(rsvp({ name: n }));
  rows[2][5] = 'hidden';
  const r = get();
  assert.deepEqual(r.items.map((i) => i.name), ['Cc Tiga', 'Aa Satu']);
  assert.equal(r.hasMore, false);
  assert.equal(r.nextBefore, null);
  assert.deepEqual([...r.meta.features], ['upsert', 'ragu', 'moderation', 'owner', 'gift']);
  assert.ok(r.meta.version);
  assert.equal(r.items[0]._row, undefined);
});

test('GET pagination cursor and limit clamping', () => {
  for (let i = 1; i <= 5; i++) post(rsvp({ name: 'Tamu Urut ' + i }));
  const p1 = get({ limit: '2' });
  assert.deepEqual(p1.items.map((i) => i.name), ['Tamu Urut 5', 'Tamu Urut 4']);
  assert.equal(p1.hasMore, true);
  const p2 = get({ limit: '2', before: p1.nextBefore });
  assert.deepEqual(p2.items.map((i) => i.name), ['Tamu Urut 3', 'Tamu Urut 2']);
  assert.equal(p2.hasMore, true);
  const p3 = get({ limit: '2', before: p2.nextBefore });
  assert.deepEqual(p3.items.map((i) => i.name), ['Tamu Urut 1']);
  assert.equal(p3.hasMore, false);
  assert.equal(get({ limit: '0' }).items.length, 1);
  assert.equal(get({ limit: '-5' }).items.length, 1);
  assert.equal(get({ limit: '999' }).items.length, 5);
  assert.equal(get({ limit: 'abc' }).items.length, 5);
});

test('GET on empty sheet', () => {
  const r = get({ limit: '1' });
  assert.deepEqual(r.items, []);
  assert.equal(r.hasMore, false);
});

test('admin actions reject missing and wrong tokens without data', () => {
  post(rsvp());
  for (const action of ['stats', 'export', 'moderate']) {
    for (const body of [{ action }, { action, token: 'wrong' }, { action, token: '' }, { action, token: TOKEN + 'x' }]) {
      clearRate();
      const r = post(body);
      assert.deepEqual(r, { ok: false, error: 'Akses ditolak.' });
    }
  }
  props = {};
  clearRate();
  assert.equal(post({ action: 'stats', token: '' }).ok, false);
  assert.equal(post({ action: 'stats' }).ok, false);
});

test('admin stats, export and moderate with valid token', () => {
  post(rsvp({ name: 'Aa Satu', attendance: 'hadir', guests: 3 }));
  post(rsvp({ name: 'Bb Dua', attendance: 'tidak_hadir' }));
  post(rsvp({ name: 'Cc Tiga', attendance: 'ragu', guests: 1 }));
  const s = post({ action: 'stats', token: TOKEN });
  assert.deepEqual(s, { ok: true, total: 3, hadir: 1, tidak_hadir: 1, ragu: 1, guests: 3, hidden: 0 });

  const m = post({ action: 'moderate', token: TOKEN, row: 3, status: 'hidden' });
  assert.deepEqual(m, { ok: true, row: 3, status: 'hidden' });
  assert.deepEqual(get().items.map((i) => i.name), ['Cc Tiga', 'Aa Satu']);
  assert.equal(post({ action: 'stats', token: TOKEN }).hidden, 1);

  const e = post({ action: 'export', token: TOKEN });
  assert.equal(e.ok, true);
  assert.equal(e.items.length, 3);
  assert.equal(e.items[1].status, 'hidden');
  assert.equal(e.items[1].row, 3);

  assert.equal(post({ action: 'moderate', token: TOKEN, row: 1, status: 'hidden' }).ok, false);
  assert.equal(post({ action: 'moderate', token: TOKEN, row: 99, status: 'hidden' }).ok, false);
  assert.equal(post({ action: 'moderate', token: TOKEN, row: 2, status: 'x' }).ok, false);
  assert.equal(post({ action: 'bogus', token: TOKEN }).ok, false);
});

test('update keeps a hidden moderation status', () => {
  post(rsvp());
  post({ action: 'moderate', token: TOKEN, row: 2, status: 'hidden' });
  clearRate();
  post(rsvp({ message: 'Revisi' }));
  assert.equal(rows[1][5], 'hidden');
});
test('named hashed admin token works for RSVP admin actions and valid admins are not locked out by failures', () => {
  const named = 'rsvp-admin-token-0123456789-abcdefghijklm';
  props.ADMIN_TOKEN_HASHES = JSON.stringify({ Ani: hashToken(named) });
  post(rsvp());
  for (let i = 0; i < 50; i++) assert.equal(post({ action: 'stats', token: 'bad-' + i }).ok, false);
  assert.equal(post({ action: 'stats', token: named }).total, 1);
  assert.equal(post({ action: 'stats', token: TOKEN }).total, 1);
  assert.equal(post({ action: 'stats', token: named + 'x' }).ok, false);
});