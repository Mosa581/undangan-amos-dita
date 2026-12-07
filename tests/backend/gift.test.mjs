// Tests for the gift confirmation part of backend/apps-script/Code.gs using mocked Google services.
// NOT run on real Google infrastructure.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hashToken } from '../../tools/hash-admin-token.mjs';

const src = readFileSync(fileURLToPath(new URL('../../backend/apps-script/Code.gs', import.meta.url)), 'utf8');
const TOKEN = 'test-token-not-real';
const BRI_FULL = '708201003800503';
const BCA_FULL = '5865612009';

let trashed, trashFail, sheets, cache, cacheExp, props, ctx, files, folders, sharingCalls, logCalls, uuidN, nowMs, sleepCalls;

function makeSheet() {
  const rows = [];
  return {
    rows,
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

const sharingNames = ['setSharing', 'addViewer', 'addViewers', 'addEditor', 'addEditors', 'setOwner'];
function sharingTrap(label) {
  const o = {};
  sharingNames.forEach((n) => { o[n] = () => { sharingCalls.push(label + '.' + n); return o; }; });
  return o;
}
function makeFolder(id) {
  return {
    ...sharingTrap('folder'),
    getId: () => id,
    createFile: (blob) => {
      const fid = 'file' + (files.size + 1);
      files.set(fid, blob);
      return { ...sharingTrap('file'), getId: () => fid };
    }
  };
}

function load() {
  const nowDate = class extends Date {
    constructor(...a) { super(...(a.length ? a : [nowMs])); }
    static now() { return nowMs; }
  };
  ctx = vm.createContext({
    JSON, Date: nowDate, Math, Number, String, parseInt, isNaN, isFinite, Object, Array,
    Logger: { log: (...a) => { logCalls.push(a); } },
    console: { log: (...a) => { logCalls.push(a); }, error: (...a) => { logCalls.push(a); }, warn: (...a) => { logCalls.push(a); }, info: (...a) => { logCalls.push(a); } },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (t) => ({ text: t, setMimeType() { return this; } })
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) && !(cacheExp.has(k) && cacheExp.get(k) <= nowMs) ? cache.get(k) : null),
        put: (k, v, ttl) => { cache.set(k, v); if (ttl) cacheExp.set(k, nowMs + ttl * 1000); else cacheExp.delete(k); }
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props[k] ?? null,
        setProperty: (k, v) => { props[k] = v; }
      })
    },
    SpreadsheetApp: (() => {
      const ss = {
        getSheetByName: (n) => sheets[n] || null,
        insertSheet: (n) => (sheets[n] = makeSheet())
      };
      return { getActive: () => ss, openById: () => ss };
    })(),
    DriveApp: {
      getFolderById: (id) => { if (!folders.has(id)) throw new Error('no folder'); return folders.get(id); },
      createFolder: (name) => { const f = makeFolder('folder' + (folders.size + 1)); f.name = name; folders.set(f.getId(), f); return f; },
      getFileById: (id) => {
        if (!files.has(id)) throw new Error('no file');
        const b = files.get(id);
        return { getBlob: () => b, setTrashed: (v) => { if (trashFail.has(id)) throw new Error('fail'); trashed.push([id, v]); return this; } };
      }
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (a, s) => crypto.createHash('sha256').update(typeof s === 'string' ? s : Buffer.from(s)).digest(),
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      sleep: (ms) => { sleepCalls.push(ms); },
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      base64Decode: (s) => {
        const buf = Buffer.from(s, 'base64');
        return Array.from(buf, (x) => (x > 127 ? x - 256 : x)); // Apps Script returns signed bytes
      },
      newBlob: (bytes, mime, name) => ({
        bytes, mime, name,
        getContentType: () => mime,
        getBytes: () => bytes
      }),
      getUuid: () => 'uuid-' + (++uuidN)
    }
  });
  vm.runInContext(src, ctx);
}

beforeEach(() => {
  sheets = {};
  trashed = [];
  trashFail = new Set();
  cache = new Map();
  cacheExp = new Map();
  sleepCalls = [];
  props = { ADMIN_TOKEN: TOKEN };
  files = new Map();
  folders = new Map();
  sharingCalls = [];
  logCalls = [];
  uuidN = 0;
  nowMs = Date.UTC(2027, 4, 1, 3, 0, 0);
  load();
});

const post = (obj) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(obj) } }).text);
const rawPost = (obj) => ctx.doPost({ postData: { contents: JSON.stringify(obj) } }).text;
const clearRate = () => { cache.clear(); cacheExp.clear(); };
let idN = 0;
const gift = (o = {}) => ({
  action: 'gift_submit', id: 'idem-' + String(++idN).padStart(6, '0'), name: 'Budi Contoh', guest: 'Keluarga Budi',
  method: 'bri', amount: 500000, reference: 'TRX-2027/05.01', website: '', ...o
});
const admin = (action, o = {}) => post({ action, token: TOKEN, ...o });
const giftRows = () => (sheets.Gifts ? sheets.Gifts.rows.slice(1) : []);

const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(40, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(40, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBP'), Buffer.alloc(40, 3)]);
const proof = (buf, mime) => ({ mime, data: buf.toString('base64') });

test('valid submit stores a Pending row and returns only ok and duplicate', () => {
  const raw = rawPost(gift());
  assert.deepEqual(JSON.parse(raw), { ok: true, duplicate: false });
  const [r] = giftRows();
  assert.equal(sheets.Gifts.rows[0].length, 16);
  assert.equal(r[0], 'uuid-1');
  assert.equal(r[2], 'Budi Contoh');
  assert.equal(r[3], 'Keluarga Budi');
  assert.equal(r[4], 'bri');
  assert.equal(r[5], 500000);
  assert.equal(r[6], 'TRX-2027/05.01');
  assert.equal(r[7], '');
  assert.equal(r[8], 'Pending');
});

test('optional fields may be omitted', () => {
  const r = post({ action: 'gift_submit', id: 'idem-abcdefgh', name: 'Siti Contoh', method: 'bca' });
  assert.deepEqual(r, { ok: true, duplicate: false });
  assert.equal(giftRows()[0][5], '');
});

test('validation failures write nothing', () => {
  const bad = [
    gift({ name: 'A' }),
    gift({ name: 'x'.repeat(81) }),
    gift({ name: undefined }),
    gift({ name: 'Bud\u0007i' }),
    gift({ name: 'Budi\nBaris' }),
    gift({ guest: 'g'.repeat(81) }),
    gift({ method: 'ovo' }),
    gift({ method: undefined }),
    gift({ amount: 'abc' }),
    gift({ amount: 0 }),
    gift({ amount: -5 }),
    gift({ amount: 1.5 }),
    gift({ amount: '1.5' }),
    gift({ amount: '1000000000000' }),
    gift({ amount: 1000000000000 }),
    gift({ reference: '<script>' }),
    gift({ reference: 'a'.repeat(61) }),
    gift({ id: 'short' }),
    gift({ id: 'bad id with spaces' }),
    gift({ id: undefined }),
    gift({ proof: 'string' }),
    gift({ proof: { mime: 'image/png' } }),
    gift({ proof: { mime: 'image/png', data: '!!!notbase64!!!' } }),
    gift({ proof: proof(Buffer.from('this is not an image at all'), 'image/png') }),
    gift({ proof: proof(PNG, 'image/jpeg') }),
    gift({ proof: proof(JPEG, 'application/pdf') }),
    gift({ proof: proof(Buffer.concat([JPEG, Buffer.alloc(400000)]), 'image/jpeg') })
  ];
  bad.forEach((b, i) => {
    clearRate();
    const r = post(b);
    assert.equal(r.ok, false, 'case ' + i);
    assert.equal(typeof r.error, 'string');
  });
  assert.equal(giftRows().length, 0);
  assert.equal(files.size, 0);
});

test('amount accepts boundary values and numeric strings', () => {
  assert.equal(post(gift({ name: 'Aa Satu', amount: 1 })).ok, true);
  assert.equal(post(gift({ name: 'Bb Dua', amount: '999999999999' })).ok, true);
  assert.equal(post(gift({ name: 'Cc Tiga', amount: '250000' })).ok, true);
  assert.deepEqual(giftRows().map((r) => r[5]), [1, 999999999999, 250000]);
});

test('formula injection is neutralized in free-text cells', () => {
  post(gift({ name: '=HYPERLINK("x")', guest: '+1 guest', reference: '-cmd' }));
  const [r] = giftRows();
  assert.equal(r[2], "'=HYPERLINK(\"x\")");
  assert.equal(r[3], "'+1 guest");
  assert.equal(r[6], "'-cmd");
});

test('honeypot pretends success and writes nothing', () => {
  const r = post(gift({ website: 'http://spam.example' }));
  assert.deepEqual(r, { ok: true, duplicate: false });
  assert.equal(giftRows().length, 0);
});

test('per-name rate limit blocks rapid repeats with different amounts', () => {
  assert.equal(post(gift({ amount: 100000 })).ok, true);
  const r = post(gift({ amount: 200000 }));
  assert.equal(r.ok, false);
  assert.match(r.error, /Terlalu cepat/);
  assert.equal(giftRows().length, 1);
});

test('global rate limit caps submissions per minute', () => {
  for (let i = 0; i < 20; i++) assert.equal(post(gift({ name: 'Tamu Nomor ' + i })).ok, true);
  const r = post(gift({ name: 'Tamu Terakhir' }));
  assert.equal(r.ok, false);
  assert.match(r.error, /sibuk/);
  assert.equal(giftRows().length, 20);
});

// The daily cap is counted from the sheet (CacheService values live at most 6 hours).
function seedDay(n, tsMs) {
  assert.equal(post(gift({ name: 'Seed Orang', reference: 'SEED-0' })).ok, true);
  const base = sheets.Gifts.rows[1];
  for (let i = 1; i < n; i++) {
    const r = base.slice();
    r[0] = 'seed-' + i; r[1] = new Date(tsMs); r[11] = 'nk' + i; r[12] = 'ik' + i; r[13] = 'tk' + i;
    sheets.Gifts.rows.push(r);
  }
  sheets.Gifts.rows[1][1] = new Date(tsMs);
  clearRate();
}
test('daily cap blocks after 300 submissions of the same UTC day, even with an empty cache', () => {
  seedDay(300, nowMs - 3600000);
  const r = post(gift());
  assert.equal(r.ok, false);
  assert.match(r.error, /harian/);
  assert.equal(giftRows().length, 300);
});

test('rows from earlier days do not count toward the daily cap', () => {
  seedDay(300, nowMs - 2 * 86400000);
  assert.equal(post(gift()).ok, true);
  assert.equal(giftRows().length, 301);
});

test('duplicate by idempotency id returns duplicate without a new row', () => {
  const g = gift();
  assert.deepEqual(post(g), { ok: true, duplicate: false });
  assert.deepEqual(post(g), { ok: true, duplicate: true });
  assert.equal(giftRows().length, 1);
});

test('proof is stored privately with the gift id as file name and no sharing calls', () => {
  assert.equal(post(gift({ proof: proof(JPEG, 'image/jpeg') })).ok, true);
  clearRate();
  assert.equal(post(gift({ name: 'Siti Contoh', proof: proof(PNG, 'image/png') })).ok, true);
  clearRate();
  assert.equal(post(gift({ name: 'Andi Contoh', proof: proof(WEBP, 'image/webp') })).ok, true);
  const rows = giftRows();
  assert.deepEqual(rows.map((r) => r[7]), ['file1', 'file2', 'file3']);
  assert.equal(files.get('file1').name, 'uuid-1.jpg');
  assert.equal(files.get('file2').name, 'uuid-2.png');
  assert.equal(files.get('file3').name, 'uuid-3.webp');
  assert.ok(![...files.values()].some((b) => /budi|siti|andi/i.test(b.name)));
  assert.equal(folders.size, 1);
  assert.equal(folders.get('folder1').name, 'Gift proofs (private)');
  assert.equal(props.GIFT_PROOF_FOLDER_ID, 'folder1');
  assert.deepEqual(sharingCalls, []);
});

test('configured proof folder is reused', () => {
  folders.set('existing', makeFolder('existing'));
  props.GIFT_PROOF_FOLDER_ID = 'existing';
  assert.equal(post(gift({ proof: proof(JPEG, 'image/jpeg') })).ok, true);
  assert.equal(folders.size, 1);
  assert.equal(files.size, 1);
});

test('GET never returns gift data and RSVP GET is unchanged', () => {
  post(gift({ name: 'Rahasia Pengirim', reference: 'REF-SECRET' }));
  post({ name: 'Budi RSVP', attendance: 'hadir', guests: 1, message: 'Selamat', website: '' });
  const text = ctx.doGet({ parameter: {} }).text;
  assert.ok(!/Rahasia|REF-SECRET|500000|uuid-1|Keluarga Budi/.test(text));
  const r = JSON.parse(text);
  assert.deepEqual(r.items.map((i) => i.name), ['Budi RSVP']);
  assert.deepEqual([...r.meta.features], ['upsert', 'ragu', 'moderation', 'owner', 'gift']);
});

test('GIFT_ENABLED=false disables gift_submit and removes the feature flag', () => {
  props.GIFT_ENABLED = 'false';
  const r = post(gift());
  assert.deepEqual(r, { ok: false, error: 'Fitur konfirmasi hadiah belum tersedia.' });
  assert.equal(giftRows().length, 0);
  assert.deepEqual([...JSON.parse(ctx.doGet({ parameter: {} }).text).meta.features], ['upsert', 'ragu', 'moderation', 'owner']);
});

test('gift admin actions reject missing, wrong and unset tokens without data', () => {
  post(gift());
  for (const action of ['gift_list', 'gift_status', 'gift_proof']) {
    for (const body of [{ action }, { action, token: 'wrong' }, { action, token: '' }, { action, token: TOKEN + 'x' }, { action, token: 123 }]) {
      clearRate();
      assert.deepEqual(post({ id: 'uuid-1', status: 'Verified', ...body }), { ok: false, error: 'Akses ditolak.' });
    }
  }
  props = {};
  clearRate();
  assert.deepEqual(post({ action: 'gift_list', token: '' }), { ok: false, error: 'Akses ditolak.' });
  assert.deepEqual(post({ action: 'gift_list' }), { ok: false, error: 'Akses ditolak.' });
  assert.equal(giftRows()[0][8], 'Pending');
});

test('gift_list returns newest first with masked account only', () => {
  post(gift({ name: 'Aa Satu', method: 'bri', amount: 100000 }));
  nowMs += 1000;
  post(gift({ name: 'Bb Dua', method: 'bca', amount: undefined, proof: proof(JPEG, 'image/jpeg') }));
  const r = admin('gift_list');
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.name), ['Bb Dua', 'Aa Satu']);
  const [b, a] = r.items;
  assert.equal(b.methodLabel, 'Bank BCA');
  assert.equal(b.accountMasked, '\u2022\u2022\u2022\u2022 2009');
  assert.equal(b.amount, null);
  assert.equal(b.hasProof, true);
  assert.equal(b.status, 'Pending');
  assert.equal(a.accountMasked, '\u2022\u2022\u2022\u2022 0503');
  assert.equal(a.amount, 100000);
  assert.equal(a.hasProof, false);
  assert.equal(a.createdAt, new Date(nowMs - 1000).toISOString());
  assert.deepEqual(Object.keys(a).sort(), ['accountMasked', 'amount', 'createdAt', 'guest', 'hasProof', 'id', 'method', 'methodLabel', 'name', 'possibleDuplicate', 'reference', 'reviewer', 'status', 'statusAt'].sort());
  const text = rawPost({ action: 'gift_list', token: TOKEN });
  assert.ok(!/file1|ProofFileId|folder/.test(text));
});

test('full account numbers never appear in code or responses', () => {
  assert.ok(!src.includes(BRI_FULL) && !src.includes(BCA_FULL));
  assert.ok(!src.includes(TOKEN));
  const texts = [
    rawPost(gift()),
    rawPost({ action: 'gift_list', token: TOKEN }),
    ctx.doGet({ parameter: {} }).text,
    rawPost({ action: 'gift_list', token: 'wrong' })
  ];
  texts.forEach((t) => assert.ok(!t.includes(BRI_FULL) && !t.includes(BCA_FULL)));
});

test('gift_status transitions with audit rows', () => {
  post(gift());
  const id = giftRows()[0][0];
  assert.deepEqual(admin('gift_status', { id, status: 'Verified', reviewer: 'Admin A' }), { ok: true, id, status: 'Verified', reviewer: 'Admin A', statusAt: new Date(nowMs).toISOString() });
  assert.equal(giftRows()[0][8], 'Verified');
  assert.equal(giftRows()[0][10], 'Admin A');
  assert.ok(giftRows()[0][9] instanceof Date);
  nowMs += 1000;
  assert.deepEqual(admin('gift_status', { id, status: 'Rejected' }), { ok: true, id, status: 'Rejected', reviewer: '', statusAt: new Date(nowMs).toISOString() });
  const audit = sheets.GiftAudit.rows;
  assert.deepEqual([...audit[0]], ['Timestamp', 'GiftId', 'From', 'To', 'Reviewer']);
  assert.deepEqual(audit.slice(1).map((a) => [...a.slice(1)]), [[id, 'Pending', 'Verified', 'Admin A'], [id, 'Verified', 'Rejected', '']]);
  assert.ok(audit.slice(1).every((a) => a.length === 5 && !/Budi|500000/.test(a.join('|'))));
  assert.equal(admin('gift_list').items[0].status, 'Rejected');
});

test('gift_status rejects invalid status, unknown id and same status', () => {
  post(gift());
  const id = giftRows()[0][0];
  assert.deepEqual(admin('gift_status', { id, status: 'Approved' }), { ok: false, error: 'Status tidak valid.' });
  assert.deepEqual(admin('gift_status', { id, status: 'verified' }), { ok: false, error: 'Status tidak valid.' });
  assert.equal(admin('gift_status', { id: 'nope', status: 'Verified' }).ok, false);
  assert.equal(admin('gift_status', { status: 'Verified' }).ok, false);
  assert.equal(admin('gift_status', { id: 2, status: 'Verified' }).ok, false);
  assert.deepEqual(admin('gift_status', { id, status: 'Pending' }), { ok: false, error: 'Status sudah sama.' });
  assert.equal(giftRows()[0][8], 'Pending');
  assert.equal(sheets.GiftAudit, undefined);
});

test('gift_status sanitizes reviewer label', () => {
  post(gift());
  const id = giftRows()[0][0];
  admin('gift_status', { id, status: 'Verified', reviewer: '=EVIL()\n' + 'x'.repeat(60) });
  const rv = giftRows()[0][10];
  assert.ok(rv.length <= 31);
  assert.ok(rv.startsWith("'=EVIL()"));
  assert.ok(!/[\n\r]/.test(rv));
});

test('gift_proof returns data only for authorized admin and only for that row', () => {
  post(gift({ proof: proof(PNG, 'image/png') }));
  clearRate();
  post(gift({ name: 'Tanpa Bukti' }));
  const [withProof, without] = giftRows().map((r) => r[0]);
  assert.deepEqual(post({ action: 'gift_proof', id: withProof }), { ok: false, error: 'Akses ditolak.' });
  const raw = rawPost({ action: 'gift_proof', token: TOKEN, id: withProof });
  const r = JSON.parse(raw);
  assert.equal(r.ok, true);
  assert.equal(r.mime, 'image/png');
  assert.equal(r.expiresInSeconds, 60);
  assert.deepEqual(Buffer.from(r.data, 'base64'), PNG);
  assert.deepEqual(Object.keys(r).sort(), ['data', 'expiresInSeconds', 'mime', 'ok']);
  assert.ok(!/https?:|file1|folder/.test(raw));
  assert.deepEqual(admin('gift_proof', { id: without }), { ok: false, error: 'Bukti tidak tersedia.' });
  assert.deepEqual(admin('gift_proof', { id: 'nope' }), { ok: false, error: 'Bukti tidak tersedia.' });
  assert.deepEqual(sharingCalls, []);
});

test('unknown gift action is rejected for admins', () => {
  assert.deepEqual(admin('gift_delete'), { ok: false, error: 'Aksi tidak dikenal.' });
});

test('nothing is logged during gift flows', () => {
  post(gift({ name: 'Log Probe', reference: 'REF-PROBE', proof: proof(JPEG, 'image/jpeg') }));
  post(gift({ name: 'x' }));
  const id = giftRows()[0][0];
  admin('gift_list');
  admin('gift_status', { id, status: 'Verified' });
  admin('gift_proof', { id });
  post({ action: 'gift_list', token: 'wrong' });
  assert.deepEqual(logCalls, []);
  assert.ok(!/Logger\.|console\./.test(src));
});

test('Code.gs never calls sharing APIs', () => {
  assert.ok(!/setSharing|addViewer|addEditor|setOwner/.test(src));
});
// ---------- FEAT-002: admin tokens, per-fingerprint throttle, idempotency ----------
const NAMED = 'named-admin-token-0123456789-abcdefghijkl';
const NAMED2 = 'second-admin-token-0123456789-abcdefghijk';
const useNamed = () => { props.ADMIN_TOKEN_HASHES = JSON.stringify({ Ani: hashToken(NAMED), 'Budi-2': hashToken(NAMED2) }); };
const asNamed = (action, o = {}) => post({ action, token: NAMED, ...o });
const cacheKeys = (prefix) => [...cache.keys()].filter((k) => k.startsWith(prefix));
test('legacy ADMIN_TOKEN still works and reports label legacy', () => {
  const r = admin('gift_list');
  assert.equal(r.ok, true);
  assert.equal(r.admin, 'legacy');
});
test('named hashed token works, label is the audit reviewer and client reviewer is ignored', () => {
  useNamed();
  post(gift());
  const id = giftRows()[0][0];
  const list = asNamed('gift_list');
  assert.equal(list.ok, true);
  assert.equal(list.admin, 'Ani');
  assert.deepEqual(asNamed('gift_status', { id, status: 'Verified', reviewer: 'Orang Lain' }), { ok: true, id, status: 'Verified', reviewer: 'Ani', statusAt: new Date(nowMs).toISOString() });
  assert.equal(giftRows()[0][10], 'Ani');
  assert.equal(sheets.GiftAudit.rows[1][4], 'Ani');
  assert.equal(post({ action: 'gift_list', token: NAMED2 }).admin, 'Budi-2');
  assert.equal(admin('gift_list').admin, 'legacy');
});
test('a valid admin is never blocked by 100 failures with different tokens in the same minute', () => {
  useNamed();
  for (let i = 0; i < 100; i++) assert.equal(post({ action: 'gift_list', token: 'guess-' + i }).ok, false);
  assert.equal(admin('gift_list').ok, true);
  assert.equal(asNamed('gift_list').ok, true);
  assert.equal(post({ action: 'stats', token: TOKEN }).ok, true);
});
test('repeated failures with the same token back off exponentially and are evaluated again afterwards', () => {
  const bad = { action: 'gift_list', token: 'same-bad-token' };
  assert.deepEqual(post(bad), { ok: false, error: 'Akses ditolak.' });
  assert.deepEqual(post(bad), { ok: false, error: 'Akses ditolak.' });
  assert.deepEqual(post(bad), { ok: false, error: 'Terlalu banyak percobaan.' }); // 3rd failure, window 5 s
  const [af] = cacheKeys('rl_af_');
  const ab = 'rl_ab_' + af.slice('rl_af_'.length);
  assert.equal(Number(cache.get(ab)), nowMs + 5000);
  assert.deepEqual(post(bad), { ok: false, error: 'Terlalu banyak percobaan.' });
  assert.equal(cache.get(af), '3'); // rejected inside the window without evaluating
  assert.equal(post({ action: 'gift_list', token: 'other-bad' }).error, 'Akses ditolak.'); // other fingerprint unaffected
  assert.equal(admin('gift_list').ok, true); // valid token unaffected
  nowMs += 6000;
  assert.equal(post(bad).error, 'Terlalu banyak percobaan.'); // 4th failure evaluated, window 10 s
  assert.equal(cache.get(af), '4');
  assert.equal(Number(cache.get(ab)), nowMs + 10000);
  nowMs += 5000;
  post(bad);
  assert.equal(cache.get(af), '4'); // still inside the 10 s window
  nowMs += 6000;
  post(bad); // 5th failure, window 20 s
  assert.equal(cache.get(af), '5');
  assert.equal(Number(cache.get(ab)), nowMs + 20000);
  nowMs += 21000;
  post(bad);
  assert.equal(Number(cache.get(ab)), nowMs + 40000);
  nowMs += 700000; // counters expire
  assert.deepEqual(post(bad), { ok: false, error: 'Akses ditolak.' });
});
test('after the global unauthenticated budget failures call sleep and still fail; the valid token passes', () => {
  for (let i = 0; i < 30; i++) post({ action: 'gift_list', token: 'g-' + i });
  assert.equal(sleepCalls.length, 0);
  for (let i = 30; i < 40; i++) assert.equal(post({ action: 'gift_list', token: 'g-' + i }).ok, false);
  assert.equal(sleepCalls.length, 10);
  assert.ok(sleepCalls.every((ms) => ms === 1000));
  assert.equal(post({ action: 'gift_list' }).ok, false); // missing token counts too
  assert.equal(admin('gift_list').ok, true);
  assert.equal(sleepCalls.length, 11);
});
test('no presented token or token hash reaches logs, cache, sheets or responses', () => {
  useNamed();
  post(gift());
  const id = giftRows()[0][0];
  const outs = [];
  for (let i = 0; i < 5; i++) outs.push(rawPost({ action: 'gift_list', token: 'leak-probe-token-' + (i % 2) }));
  outs.push(rawPost({ action: 'gift_status', token: NAMED, id, status: 'Verified' }));
  outs.push(rawPost({ action: 'gift_list', token: TOKEN }));
  outs.push(rawPost({ action: 'gift_list', token: NAMED2 }));
  const secrets = [TOKEN, NAMED, NAMED2, 'leak-probe-token-0', 'leak-probe-token-1'];
  const hashes = [...secrets.map(hashToken), ...secrets.map((s) => hashToken('fp:' + s))];
  const haystack = JSON.stringify([logCalls, outs, [...cache.entries()], sheets.Gifts.rows, sheets.GiftAudit.rows]);
  secrets.forEach((s) => assert.ok(!haystack.includes(s), 'token leaked'));
  hashes.forEach((h) => assert.ok(!haystack.includes(h), 'hash leaked'));
  assert.deepEqual(logCalls, []);
});
test('malformed ADMIN_TOKEN_HASHES does not throw and legacy keeps working', () => {
  for (const raw of ['{not json', '[1,2]', '"text"', '123', '{"Ani":123}', '{"bad/label":"' + hashToken(NAMED) + '"}', '{"legacy":"' + hashToken(NAMED) + '"}']) {
    props.ADMIN_TOKEN_HASHES = raw;
    clearRate();
    assert.equal(admin('gift_list').ok, true, raw);
    assert.equal(post({ action: 'gift_list', token: NAMED }).ok, false, raw);
  }
  props = { ADMIN_TOKEN_HASHES: JSON.stringify({ Ani: hashToken(NAMED) }) }; // no legacy token at all
  assert.equal(post({ action: 'gift_list', token: NAMED }).ok, true);
  assert.equal(post({ action: 'gift_list', token: TOKEN }).ok, false);
});
test('legitimate repeat gift with the same name, method and amount is stored twice without flag', () => {
  assert.deepEqual(post(gift({ reference: '' })), { ok: true, duplicate: false });
  nowMs += 31000;
  assert.deepEqual(post(gift({ reference: '' })), { ok: true, duplicate: false });
  assert.equal(giftRows().length, 2);
  assert.deepEqual(giftRows().map((r) => r[15]), ['', '']);
  assert.deepEqual(admin('gift_list').items.map((i) => i.possibleDuplicate), [false, false]);
});
test('same idempotency id never creates a second row, even much later', () => {
  const g = gift();
  assert.deepEqual(post(g), { ok: true, duplicate: false });
  nowMs += 3600000;
  assert.deepEqual(post(g), { ok: true, duplicate: true });
  assert.equal(giftRows().length, 1);
});
test('double submit with a new id within seconds is collapsed, including proof upload', () => {
  const g = gift({ proof: proof(JPEG, 'image/jpeg') });
  assert.deepEqual(post(g), { ok: true, duplicate: false });
  nowMs += 3000;
  assert.deepEqual(post({ ...g, id: 'idem-other-id-1' }), { ok: true, duplicate: true });
  assert.equal(giftRows().length, 1);
  assert.equal(files.size, 1);
  assert.deepEqual(post(gift({ name: 'Orang Lain', reference: '' })), { ok: true, duplicate: false });
  assert.equal(giftRows().length, 2);
});
test('same reference from two senders is stored and flagged possible_duplicate, never rejected', () => {
  assert.deepEqual(post(gift({ name: 'Aa Satu', reference: 'TRX 99' })), { ok: true, duplicate: false });
  assert.deepEqual(post(gift({ name: 'Bb Dua', reference: 'trx99' })), { ok: true, duplicate: false });
  assert.deepEqual(post(gift({ name: 'Cc Tiga', reference: 'TRX99', method: 'bca' })), { ok: true, duplicate: false }); // other method
  assert.equal(giftRows().length, 3);
  assert.deepEqual(giftRows().map((r) => r[15]), ['', 'possible_duplicate', '']);
  const r = admin('gift_list');
  assert.deepEqual(r.items.map((i) => [i.name, i.possibleDuplicate]), [['Cc Tiga', false], ['Bb Dua', true], ['Aa Satu', false]]);
  const raw = rawPost({ action: 'gift_list', token: TOKEN });
  assert.ok(!/TxnKey|ProofHash|IdemKey|txnKey|proofHash|possible_duplicate/.test(raw));
  assert.ok(!giftRows().some((row) => raw.includes(row[13]) && row[13] !== ''));
});
test('same proof bytes from different senders are flagged', () => {
  assert.equal(post(gift({ name: 'Aa Satu', reference: '', proof: proof(JPEG, 'image/jpeg') })).duplicate, false);
  assert.equal(post(gift({ name: 'Bb Dua', reference: '', proof: proof(JPEG, 'image/jpeg') })).duplicate, false);
  assert.equal(post(gift({ name: 'Cc Tiga', reference: '', proof: proof(PNG, 'image/png') })).duplicate, false);
  assert.deepEqual(giftRows().map((r) => r[15]), ['', 'possible_duplicate', '']);
  assert.ok(giftRows()[0][14] !== '' && giftRows()[0][14] === giftRows()[1][14]);
});
test('an older Gifts sheet with a 13-column header is extended and old rows still list', () => {
  const sh = makeSheet();
  sh.rows.push(['Id', 'Timestamp', 'Name', 'Guest', 'Method', 'Amount', 'Reference', 'ProofFileId', 'Status', 'StatusAt', 'Reviewer', 'NameKey', 'IdemKey']);
  sh.rows.push(['old-1', new Date(nowMs - 86400000), 'Lama', '', 'bri', 1000, '', '', 'Pending', '', '', 'nk', 'ik']);
  sheets.Gifts = sh;
  assert.equal(post(gift({ name: 'Baru Satu' })).ok, true);
  assert.deepEqual([...sh.rows[0]], ['Id', 'Timestamp', 'Name', 'Guest', 'Method', 'Amount', 'Reference', 'ProofFileId', 'Status', 'StatusAt', 'Reviewer', 'NameKey', 'IdemKey', 'TxnKey', 'ProofHash', 'Flag']);
  const r = admin('gift_list');
  assert.deepEqual(r.items.map((i) => [i.name, i.possibleDuplicate]), [['Baru Satu', false], ['Lama', false]]);
});
// ---- gift_purge ----
const DAY = 86400000;
function seedPurge() {
  const mk = (n, status, ageDays, withProof = true) => {
    const r = post(gift({ name: 'Nama' + n, amount: 111000 + n, reference: 'REF' + n, ...(withProof ? { proof: proof(JPEG, 'image/jpeg') } : {}) }));
    assert.equal(r.ok, true);
    const row = sheets.Gifts.rows[sheets.Gifts.rows.length - 1];
    row[8] = status;
    row[9] = new Date(nowMs - ageDays * DAY);
    return row[0];
  };
  clearRate();
  const ids = {
    oldVerified: mk(1, 'Verified', 100),
    oldRejected: mk(2, 'Rejected', 95),
    oldPending: mk(3, 'Pending', 400),
    recentVerified: mk(4, 'Verified', 10),
    oldNoProof: mk(5, 'Verified', 200, false)
  };
  return ids;
}
const rowOf = (id) => giftRows().find((r) => r[0] === id);
test('gift_purge rejects wrong or missing token', () => {
  seedPurge();
  assert.equal(post({ action: 'gift_purge', token: 'wrong', dryRun: false }).ok, false);
  assert.equal(post({ action: 'gift_purge', dryRun: false }).ok, false);
  assert.equal(trashed.length, 0);
});
test('gift_purge defaults to dry run and explicit true deletes nothing', () => {
  seedPurge();
  const before = JSON.stringify(sheets.Gifts.rows);
  for (const o of [{}, { dryRun: true }, { dryRun: 'false' }, { dryRun: 0 }, { dryRun: null }]) {
    assert.deepEqual(admin('gift_purge', o), { ok: true, dryRun: true, retentionDays: 90, eligible: 2 });
  }
  assert.equal(trashed.length, 0);
  assert.equal(JSON.stringify(sheets.Gifts.rows), before);
  assert.equal(sheets.GiftAudit, undefined);
});
test('gift_purge trashes only old Verified/Rejected proofs and keeps rows', () => {
  const ids = seedPurge();
  const n = sheets.Gifts.rows.length;
  const r = admin('gift_purge', { dryRun: false });
  assert.deepEqual(r, { ok: true, dryRun: false, retentionDays: 90, purged: 2, failed: 0 });
  assert.equal(sheets.Gifts.rows.length, n);
  assert.equal(trashed.length, 2);
  assert.ok(trashed.every(([, v]) => v === true));
  assert.equal(rowOf(ids.oldVerified)[7], '');
  assert.equal(rowOf(ids.oldRejected)[7], '');
  assert.notEqual(rowOf(ids.oldPending)[7], '');
  assert.notEqual(rowOf(ids.recentVerified)[7], '');
  assert.equal(rowOf(ids.oldPending)[8], 'Pending');
  assert.equal(rowOf(ids.oldVerified)[2], 'Nama1');
  assert.deepEqual(sharingCalls, []);
  assert.deepEqual(logCalls, []);
  assert.deepEqual(admin('gift_purge', { dryRun: false }), { ok: true, dryRun: false, retentionDays: 90, purged: 0, failed: 0 });
});
test('gift_purge audit rows have 5 cells and no personal data', () => {
  const ids = seedPurge();
  admin('gift_purge', { dryRun: false });
  const audit = sheets.GiftAudit.rows.slice(1);
  assert.equal(audit.length, 2);
  for (const a of audit) {
    assert.equal(a.length, 5);
    assert.deepEqual([...a.slice(2, 4)], ['proof', 'purged']);
    assert.ok([ids.oldVerified, ids.oldRejected].includes(a[1]));
    assert.equal(a[4], 'legacy');
    const flat = JSON.stringify(a);
    assert.ok(!/Nama\d|REF\d|11100\d|Keluarga/.test(flat));
  }
});
test('gift_purge retention property override and invalid fallback', () => {
  seedPurge();
  props.GIFT_PROOF_RETENTION_DAYS = '5';
  assert.equal(admin('gift_purge').eligible, 3);
  props.GIFT_PROOF_RETENTION_DAYS = '150';
  assert.deepEqual(admin('gift_purge'), { ok: true, dryRun: true, retentionDays: 150, eligible: 0 });
  for (const bad of ['0', '3651', '-3', 'abc', '1.5', '', '  ']) {
    props.GIFT_PROOF_RETENTION_DAYS = bad;
    assert.equal(admin('gift_purge').retentionDays, 90, bad);
  }
});
test('gift_purge counts failed trash and keeps that proof reference', () => {
  const ids = seedPurge();
  trashFail.add(rowOf(ids.oldVerified)[7]);
  const r = admin('gift_purge', { dryRun: false });
  assert.deepEqual(r, { ok: true, dryRun: false, retentionDays: 90, purged: 1, failed: 1 });
  assert.notEqual(rowOf(ids.oldVerified)[7], '');
  assert.equal(sheets.GiftAudit.rows.length, 2);
});
test('purgeExpiredProofs runs the core with label trigger', () => {
  const ids = seedPurge();
  const r = ctx.purgeExpiredProofs();
  assert.equal(r.purged, 2);
  assert.equal(rowOf(ids.oldRejected)[7], '');
  assert.equal(sheets.GiftAudit.rows[1][4], 'trigger');
});
test('gift_proof after purge returns Bukti tidak tersedia.', () => {
  const ids = seedPurge();
  assert.equal(admin('gift_proof', { id: ids.oldVerified }).ok, true);
  admin('gift_purge', { dryRun: false });
  assert.deepEqual(admin('gift_proof', { id: ids.oldVerified }), { ok: false, error: 'Bukti tidak tersedia.' });
});
test('gift_purge processes at most 50 rows per call', () => {
  seedPurge();
  for (let i = 0; i < 60; i++) {
    sheets.Gifts.rows.push(['bulk' + i, new Date(nowMs), 'x', '', 'bri', '', '', 'f' + i, 'Verified', new Date(nowMs - 200 * DAY), 'a', '', '', '', '', '']);
    files.set('f' + i, { getContentType: () => 'image/jpeg', getBytes: () => [1] });
  }
  assert.equal(admin('gift_purge').eligible, 62);
  assert.equal(admin('gift_purge', { dryRun: false }).purged, 50);
  assert.equal(admin('gift_purge', { dryRun: false }).purged, 12);
});

// ======== Hardening: error boundary, RSVP integrity/ownership, atomic proof, pagination ========
const RSVP_HEADERS = ['Timestamp', 'Name', 'Attendance', 'Guests', 'Message', 'Status', 'Key', 'Owner'];
const rsvp = (o = {}) => ({ name: 'Budi Contoh', attendance: 'hadir', guests: 2, message: 'Selamat', website: '', ...o });
const getJson = (p = {}) => JSON.parse(ctx.doGet({ parameter: p }).text);
const OWN_A = 'owner-secret-AAAAAAAAAAAA';
const OWN_B = 'owner-secret-BBBBBBBBBBBB';
const rsvpRows = () => (sheets.RSVP ? sheets.RSVP.rows.slice(1) : []);
function seedRsvpSheet(header = RSVP_HEADERS) {
  sheets.RSVP = makeSheet();
  sheets.RSVP.rows.push(header.slice());
  return sheets.RSVP;
}

test('lock timeout returns JSON (no HTML) for RSVP and gift_submit', () => {
  ctx.LockService = { getScriptLock: () => ({ waitLock() { throw new Error('Lock timeout: another process was holding the lock for too long.'); }, releaseLock() {} }) };
  for (const body of [rsvp(), gift()]) {
    const out = ctx.doPost({ postData: { contents: JSON.stringify(body) } });
    assert.deepEqual(JSON.parse(out.text), { ok: false, error: 'Server sedang sibuk. Coba lagi sebentar lagi.' });
  }
  assert.equal(rsvpRows().length, 0);
  assert.equal(giftRows().length, 0);
});

test('unexpected sheet errors become a JSON error in doPost and doGet', () => {
  seedRsvpSheet().appendRow = () => { throw new Error('Service Spreadsheets failed'); };
  const r = post(rsvp());
  assert.deepEqual(r, { ok: false, error: 'Terjadi gangguan pada server. Silakan coba lagi nanti.' });
  ctx.SpreadsheetApp = { getActive: () => { throw new Error('boom'); }, openById: () => { throw new Error('boom'); } };
  const g = getJson();
  assert.equal(g.ok, false);
  assert.equal(g.items, undefined);
  assert.match(g.error, /gangguan/);
  const q = post({ action: 'stats', token: TOKEN });
  assert.equal(q.ok, false);
  const quota = (() => {
    ctx.SpreadsheetApp = { getActive: () => { throw new Error('Service invoked too many times for one day: properties.'); } };
    return post(rsvp());
  })();
  assert.match(quota.error, /sibuk/);
});

test('malformed bodies never throw', () => {
  for (const contents of ['', 'null', '[]', '"x"', '{', undefined]) {
    const out = ctx.doPost({ postData: { contents } });
    assert.deepEqual(JSON.parse(out.text), { ok: false, error: 'Permintaan tidak valid.' });
  }
  assert.equal(JSON.parse(ctx.doPost(undefined).text).ok, false);
  assert.equal(JSON.parse(ctx.doPost({}).text).ok, false);
});

test('cache failures do not turn a stored write into an error', () => {
  ctx.CacheService = { getScriptCache: () => ({ get: () => null, put: () => { throw new Error('cache down'); } }) };
  assert.deepEqual(post(rsvp()), { ok: true, updated: false });
  assert.deepEqual(post(gift()), { ok: true, duplicate: false });
});

test('neutralize_ covers formula characters and leading whitespace', () => {
  for (const s of ['=1+1', '+1', '-1', '@x', ' =1', '\t=1', '\r=1', '\u00A0=1']) assert.equal(ctx.neutralize_(s), "'" + s, JSON.stringify(s));
  for (const s of ['Budi', '', 'a=b', "'x"]) assert.equal(ctx.neutralize_(s), s);
});

test('Key column is a prefixed hash, so a formula-like name never reaches it and upsert still works', () => {
  assert.equal(post(rsvp({ name: '=HYPERLINK("x")', message: '=SUM(1)' })).updated, false);
  const [r] = rsvpRows();
  assert.match(r[6], /^k1:[A-Za-z0-9_-]+=*$/);
  assert.equal(r[1], "'=HYPERLINK(\"x\")");
  assert.equal(r[4], "'=SUM(1)");
  clearRate();
  assert.equal(post(rsvp({ name: '=HYPERLINK("x")', attendance: 'ragu' })).updated, true);
  assert.equal(rsvpRows().length, 1);
  assert.equal(rsvpRows()[0][2], 'ragu');
});

test('control characters: rejected in names, stripped from messages (line breaks stay)', () => {
  assert.equal(post(rsvp({ name: 'Bud\u0000i' })).ok, false);
  assert.equal(post(rsvp({ message: 'a\u0000b\nc\u0007' })).ok, true);
  assert.equal(rsvpRows()[0][4], 'ab\nc');
});

test('legacy rows (raw normalized key, 7 columns, no owner) are still matched and migrated', () => {
  seedRsvpSheet(RSVP_HEADERS.slice(0, 7)).rows.push([new Date(nowMs), 'Budi Contoh', 'hadir', 1, 'lama', 'hidden', 'budi contoh']);
  const r = post(rsvp({ message: 'baru' }));
  assert.deepEqual(r, { ok: true, updated: true });
  assert.equal(rsvpRows().length, 1);
  assert.equal(rsvpRows()[0][4], 'baru');
  assert.equal(rsvpRows()[0][5], 'hidden');           // moderation kept
  assert.match(rsvpRows()[0][6], /^k1:/);              // migrated to the hashed key
  assert.equal(sheets.RSVP.rows[0].length, 8);         // header extended with Owner
  assert.equal(sheets.RSVP.rows[0][7], 'Owner');
});

test('a numeric legacy key stored as a number is still matched', () => {
  seedRsvpSheet().rows.push([new Date(nowMs), '12345', 'hadir', 1, '', 'approved', 12345, '']);
  assert.equal(post(rsvp({ name: '12345' })).updated, true);
  assert.equal(rsvpRows().length, 1);
});

test('RSVP ownership: same name from another browser cannot overwrite', () => {
  assert.deepEqual(post(rsvp({ owner: OWN_A, message: 'asli' })), { ok: true, updated: false });
  assert.match(rsvpRows()[0][7], /^o1:/);
  assert.ok(!rsvpRows()[0][7].includes(OWN_A));
  clearRate();
  const bad = post(rsvp({ owner: OWN_B, message: 'timpa' }));
  assert.equal(bad.ok, false);
  assert.match(bad.error, /perangkat lain/);
  clearRate();
  assert.equal(post(rsvp({ message: 'tanpa owner' })).ok, false); // owner-less client cannot touch an owned row
  assert.equal(rsvpRows()[0][4], 'asli');
  clearRate();
  assert.deepEqual(post(rsvp({ owner: OWN_A, message: 'revisi' })), { ok: true, updated: true });
  assert.equal(rsvpRows()[0][4], 'revisi');
  assert.equal(rsvpRows().length, 1);
});

test('rows without an owner can be claimed once, then are protected; owner stays after owner-less legacy bodies fail', () => {
  assert.equal(post(rsvp()).ok, true);                 // legacy body, no owner
  assert.equal(rsvpRows()[0][7], '');
  clearRate();
  assert.equal(post(rsvp({ message: 'update lama' })).updated, true);   // legacy behaviour kept
  clearRate();
  assert.equal(post(rsvp({ owner: OWN_A })).updated, true);             // claim
  clearRate();
  assert.equal(post(rsvp({ owner: OWN_B })).ok, false);
});

test('malformed owner is rejected and different names never conflict', () => {
  for (const owner of ['short', 'has space inside 123456', 'x'.repeat(65), 123456789012345678, {}]) {
    clearRate();
    assert.deepEqual(post(rsvp({ owner })), { ok: false, error: 'Permintaan tidak valid.' });
  }
  assert.equal(rsvpRows().length, 0);
  assert.equal(post(rsvp({ name: 'Siti A', owner: OWN_A })).ok, true);
  assert.equal(post(rsvp({ name: 'Siti B', owner: OWN_B })).ok, true);
});

test('Key and Owner hashes never appear in GET, stats or export output', () => {
  post(rsvp({ owner: OWN_A }));
  const outs = [ctx.doGet({ parameter: {} }).text, JSON.stringify(post({ action: 'stats', token: TOKEN })), JSON.stringify(post({ action: 'export', token: TOKEN }))];
  for (const o of outs) assert.ok(!/k1:|o1:/.test(o));
});

test('an older RSVP sheet header is extended without touching existing rows', () => {
  seedRsvpSheet(['Timestamp', 'Name', 'Attendance', 'Guests', 'Message']).rows.push([new Date(nowMs), 'Lama', 'hadir', 1, 'halo']);
  assert.equal(getJson().items.length, 1);
  assert.deepEqual([...sheets.RSVP.rows[0]], RSVP_HEADERS);
  assert.equal(sheets.RSVP.rows[1][1], 'Lama');
});

test('proof file is trashed when the Gifts row cannot be written, and a retry works', () => {
  assert.equal(post(gift({ name: 'Seed Dulu', reference: 'S1' })).ok, true); // creates the Gifts sheet
  clearRate();
  const original = sheets.Gifts.appendRow;
  sheets.Gifts.appendRow = () => { throw new Error('Service Spreadsheets failed'); };
  const g = gift({ name: 'Pengirim Baru', reference: 'S2', proof: proof(JPEG, 'image/jpeg') });
  const r = post(g);
  assert.equal(r.ok, false);
  assert.match(r.error, /gangguan/);
  assert.deepEqual(trashed, [['file1', true]]);
  assert.equal(giftRows().length, 1);
  sheets.Gifts.appendRow = original;
  clearRate();
  assert.deepEqual(post(g), { ok: true, duplicate: false });
  assert.equal(giftRows().length, 2);
});

test('a failing trash during cleanup does not mask the JSON error', () => {
  assert.equal(post(gift({ name: 'Seed Dulu', reference: 'S1' })).ok, true);
  clearRate();
  sheets.Gifts.appendRow = () => { throw new Error('x'); };
  trashFail.add('file1');
  const r = post(gift({ name: 'Pengirim Baru', reference: 'S2', proof: proof(JPEG, 'image/jpeg') }));
  assert.equal(r.ok, false);
});

test('gift_status returns the stored reviewer: sanitized label for legacy, server label for named', () => {
  post(gift());
  const id = giftRows()[0][0];
  const r = admin('gift_status', { id, status: 'Verified', reviewer: '  Rina\n ' });
  assert.equal(r.reviewer, 'Rina');
  assert.equal(giftRows()[0][10], 'Rina');
});

test('purgeProofs_ opens the audit sheet once per run, and not at all when nothing is purged', () => {
  seedPurge();
  const audit = makeSheet();
  audit.rows.push(['Timestamp', 'GiftId', 'From', 'To', 'Reviewer']);
  let opens = 0;
  const gr = audit.getRange;
  audit.getRange = (r, c, nr, nc) => { if (r === 1) opens++; return gr(r, c, nr, nc); };
  sheets.GiftAudit = audit;
  assert.equal(admin('gift_purge', { dryRun: false }).purged, 2);
  assert.equal(opens, 1);
  opens = 0;
  assert.equal(admin('gift_purge', { dryRun: false }).purged, 0);
  assert.equal(opens, 0);
});

test('gift_list is paginated newest first with a cursor and bounded page size', () => {
  for (let i = 1; i <= 5; i++) { assert.equal(post(gift({ name: 'Tamu Gift ' + i, reference: 'R' + i })).ok, true); clearRate(); }
  const all = admin('gift_list');
  assert.equal(all.items.length, 5);
  assert.equal(all.hasMore, false);
  assert.equal(all.nextBefore, null);
  const p1 = admin('gift_list', { limit: 2 });
  assert.deepEqual(p1.items.map((i) => i.name), ['Tamu Gift 5', 'Tamu Gift 4']);
  assert.equal(p1.hasMore, true);
  const p2 = admin('gift_list', { limit: 2, before: p1.nextBefore });
  assert.deepEqual(p2.items.map((i) => i.name), ['Tamu Gift 3', 'Tamu Gift 2']);
  const p3 = admin('gift_list', { limit: 2, before: p2.nextBefore });
  assert.deepEqual(p3.items.map((i) => i.name), ['Tamu Gift 1']);
  assert.equal(p3.hasMore, false);
  assert.equal(admin('gift_list', { limit: 0 }).items.length, 1);
  assert.equal(admin('gift_list', { limit: 'abc' }).items.length, 5);
});

test('doGet reads in blocks of at most 100 rows and only public columns, across hidden rows', () => {
  const sh = seedRsvpSheet();
  for (let i = 1; i <= 250; i++) sh.rows.push([new Date(nowMs + i), 'Tamu ' + i, 'hadir', 1, 'm' + i, i % 7 === 0 ? 'hidden' : 'approved', 'k' + i, 'o' + i]);
  const calls = [];
  const gr = sh.getRange;
  sh.getRange = (r, c, nr, nc) => { calls.push([r, c, nr, nc]); return gr(r, c, nr, nc); };
  const seen = [];
  let before;
  for (let guard = 0; guard < 50; guard++) {
    const page = getJson(before ? { limit: '50', before } : { limit: '50' });
    seen.push(...page.items.map((i) => i.name));
    if (!page.hasMore) break;
    before = page.nextBefore;
  }
  const expected = [];
  for (let i = 250; i >= 1; i--) if (i % 7 !== 0) expected.push('Tamu ' + i);
  assert.deepEqual(seen, expected);
  const dataReads = calls.filter(([r, , nr]) => !(r === 1 && nr === 1));
  assert.ok(dataReads.every(([, c, nr, nc]) => c === 1 && nr <= 100 && nc === 6), JSON.stringify(dataReads.slice(0, 3)));
});
// ======== plain_ / apostrof penetral dan pesan kepemilikan ========
test('plain_ strips only the neutralizing apostrophe, in both storage forms', () => {
  for (const s of ["'=1+1", "'+1", "'-1", "'@x", "' =1"]) assert.equal(ctx.plain_(s), s.slice(1), s);
  for (const s of ['=1+1', 'Budi', "'Budi", "it's", '', "'"]) assert.equal(ctx.plain_(s), s, s);
  assert.equal(ctx.plain_(null), '');
  assert.equal(ctx.plain_(undefined), '');
  assert.equal(ctx.plain_(42), '42');
});

test('GET and export give the same text whether Sheets kept or consumed the apostrophe', () => {
  const sh = seedRsvpSheet();
  sh.rows.push([new Date(nowMs), "'=1+1", 'hadir', 1, "'+SUM(1)", 'approved', 'k1:a', '']);    // apostrophe kept
  sh.rows.push([new Date(nowMs), '=2+2', 'hadir', 1, '+SUM(2)', 'approved', 'k1:b', '']);       // apostrophe consumed
  sh.rows.push([new Date(nowMs), "'Budi", 'hadir', 1, "Ia berkata 'halo'", 'approved', 'k1:c', '']);
  const items = getJson().items;
  assert.deepEqual(items.map((i) => i.name), ["'Budi", '=2+2', '=1+1']);
  assert.deepEqual(items.map((i) => i.message), ["Ia berkata 'halo'", '+SUM(2)', '+SUM(1)']);
  const ex = post({ action: 'export', token: TOKEN }).items;
  assert.deepEqual(ex.map((i) => i.name), ['=1+1', '=2+2', "'Budi"]);
});

test('gift_list strips the neutralizing apostrophe from text fields', () => {
  post(gift({ name: '=Evil', guest: '+tamu', reference: 'TRX-1' }));
  const it = admin('gift_list').items[0];
  assert.equal(giftRows()[0][2], "'=Evil");        // stored neutralized
  assert.equal(it.name, '=Evil');                   // shown as typed
  assert.equal(it.guest, '+tamu');
});

test('upsert still matches rows whose Key is a legacy raw or legacy neutralized key', () => {
  for (const storedKey of ['=cmd', "'=cmd"]) {
    seedRsvpSheet().rows.push([new Date(nowMs), "'=cmd", 'hadir', 1, 'lama', 'approved', storedKey, '']);
    clearRate();
    assert.deepEqual(post(rsvp({ name: '=cmd', message: 'baru' })), { ok: true, updated: true }, storedKey);
    assert.equal(rsvpRows().length, 1, storedKey);
    assert.match(rsvpRows()[0][6], /^k1:/);
  }
});

test('ownership conflict message is friendly and covers the WhatsApp to Chrome/Safari case', () => {
  post(rsvp({ owner: OWN_A }));
  clearRate();
  const r = post(rsvp({ owner: OWN_B }));
  assert.equal(r.ok, false);
  for (const re of [/perangkat lain/, /browser lain/, /WhatsApp/, /Chrome atau Safari/, /hubungi mempelai/, /pembeda pada nama/]) assert.match(r.error, re);
  assert.ok(r.error.length < 400);
});
test('SHEET_NAME property selects an existing RSVP tab and keeps its own headers', () => {
  const sh = makeSheet();
  sh.rows.push(['Timestamp', 'Nama', 'Kehadiran', 'Jumlah Orang', 'Ucapan']);
  sh.rows.push([new Date(nowMs), 'Lama', 'hadir', 1, 'halo']);
  sheets.Sheet1 = sh;
  props.SHEET_NAME = 'Sheet1';
  assert.deepEqual(getJson().items.map((i) => i.name), ['Lama']);
  assert.deepEqual(post(rsvp({ name: '=1+1', message: '=1' })), { ok: true, updated: false });
  assert.deepEqual([...sh.rows[0].slice(0, 5)], ['Timestamp', 'Nama', 'Kehadiran', 'Jumlah Orang', 'Ucapan']);
  assert.deepEqual([...sh.rows[0].slice(5)], ['Status', 'Key', 'Owner']);
  assert.equal(sh.rows[2][1], "'=1+1");
  assert.equal(sh.rows[2][4], "'=1");
  assert.equal(sheets.RSVP, undefined);
  assert.deepEqual(getJson().items.map((i) => i.name), ['=1+1', 'Lama']);
});
