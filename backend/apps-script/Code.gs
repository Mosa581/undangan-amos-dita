/**
 * Wedding invitation backend (RSVP + wishes + gift confirmation) for Google Apps Script.
 *
 * STATUS: NOT DEPLOYED. Not run on Google infrastructure. Only tested in Node
 * with mocked Google services (tests/backend/code.test.mjs).
 *
 * Script Properties (Project Settings > Script properties):
 *   ADMIN_TOKEN  legacy shared secret for admin actions (isolated testing only; label "legacy")
 *   ADMIN_TOKEN_HASHES  JSON {"<label>":"<sha256 web-safe base64 of token>"}; named admin tokens stored
 *                hashed (see tools/hash-admin-token.mjs). Labels: 1..30 chars of [A-Za-z0-9 ._-].
 *                Tokens must be random and at least 32 chars; unsalted SHA-256 is acceptable only for
 *                such high-entropy tokens. Invalid JSON is ignored.
 *   SHEET_ID     optional; spreadsheet id. Falls back to SpreadsheetApp.getActive()
 *
 * Sheet columns: Timestamp | Name | Attendance | Guests | Message | Status | Key | Owner
 *   Key   = 'k1:' + hash of the normalized name (legacy rows keep the raw normalized name and still match)
 *   Owner = 'o1:' + hash of the optional per-browser secret sent as body.owner (RSVP ownership, see CONTRACT.md)
 */

var VERSION = '2.0.0';
var FEATURES = ['upsert', 'ragu', 'moderation', 'owner'];
var SHEET_NAME = 'RSVP';
var HEADERS = ['Timestamp', 'Name', 'Attendance', 'Guests', 'Message', 'Status', 'Key', 'Owner'];
var COL = { TS: 1, NAME: 2, ATT: 3, GUESTS: 4, MSG: 5, STATUS: 6, KEY: 7, OWNER: 8 };
var PUBLIC_COLS = COL.STATUS; // columns read for GET/stats/export: never Key or Owner
var ATTENDANCE = ['hadir', 'tidak_hadir', 'ragu'];
var NAME_RATE_SECONDS = 30;
var GLOBAL_RATE_MAX = 30;
var DEFAULT_LIMIT = 20;
var MAX_LIMIT = 50;
var GET_BLOCK_ROWS = 100;      // doGet reads the sheet backwards in blocks of this many rows
var LOCK_WAIT_MS = 10000;
var OWNER_RE = /^[A-Za-z0-9_-]{16,64}$/;
var MSG_BUSY = 'Server sedang sibuk. Coba lagi sebentar lagi.';
var MSG_ERROR = 'Terjadi gangguan pada server. Silakan coba lagi nanti.';
// Shown to a guest whose name was already saved from another browser or device (for example the link
// was first opened in the WhatsApp in-app browser and now in Chrome/Safari). Keep the text friendly,
// explain why, and give both ways out. Tests match the words "perangkat lain" and "hubungi mempelai".
var MSG_OWNER = 'Nama ini sudah tercatat dari perangkat lain atau browser lain (misalnya link dibuka dulu di WhatsApp, lalu pindah ke Chrome atau Safari). ' +
  'Untuk mengubah kehadiran, silakan hubungi mempelai. ' +
  'Jika Anda orang yang berbeda dengan nama yang sama, tambahkan pembeda pada nama, misalnya nama keluarga atau asal.';

// Gift confirmation. Only the last 4 digits of each account are stored here;
// never put a full account number in this file.
var GIFT_METHODS = [
  { id: 'bri', label: 'Bank BRI', last4: '0503' },
  { id: 'bca', label: 'Bank BCA', last4: '2009' }
];
var GIFT_SHEET = 'Gifts';
var GIFT_HEADERS = ['Id', 'Timestamp', 'Name', 'Guest', 'Method', 'Amount', 'Reference', 'ProofFileId', 'Status', 'StatusAt', 'Reviewer', 'NameKey', 'IdemKey', 'TxnKey', 'ProofHash', 'Flag'];
var GC = { ID: 1, TS: 2, NAME: 3, GUEST: 4, METHOD: 5, AMOUNT: 6, REF: 7, PROOF: 8, STATUS: 9, STATUS_AT: 10, REVIEWER: 11, NAME_KEY: 12, IDEM: 13, TXN: 14, PROOFHASH: 15, FLAG: 16 };
var AUDIT_SHEET = 'GiftAudit';
var AUDIT_HEADERS = ['Timestamp', 'GiftId', 'From', 'To', 'Reviewer'];
var GIFT_STATUSES = ['Pending', 'Verified', 'Rejected'];
var GIFT_PROOF_MAX_BYTES = 400000;
var GIFT_AMOUNT_MAX = 999999999999;
var GIFT_NAME_RATE_SECONDS = 30;
var GIFT_GLOBAL_RATE_MAX = 20;
var GIFT_DAILY_MAX = 300;
// Accidental double submit window. Same id is always idempotent. Same reference/proof is only flagged.
var GIFT_DOUBLE_SUBMIT_MS = 8000;
// Admin throttle: per presented-token fingerprint, never a global lockout (see handleAdmin_).
var ADMIN_FAIL_FREE = 3;
var ADMIN_FAIL_TTL = 600;
var ADMIN_BACKOFF_BASE = 5;
var ADMIN_BACKOFF_MAX = 300;
var ADMIN_UNAUTH_BUDGET = 30;
var ADMIN_LABEL_RE = /^[A-Za-z0-9 ._-]{1,30}$/;
var GIFT_PROOF_FOLDER_NAME = 'Gift proofs (private)';
var GIFT_LIST_DEFAULT = 200;
var GIFT_LIST_MAX = 500;

// ---------- helpers ----------

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function fail_(msg) {
  return jsonOut_({ ok: false, error: msg });
}

// Response used for every unexpected failure. Always JSON, never an HTML error page.
function errorOut_(err) {
  var text = String(err && err.message ? err.message : err);
  var busy = !!(err && err.busy) || /too many times|quota|rate limit|limit exceeded|timed out|lock timeout|obtain lock/i.test(text);
  var msg = busy ? MSG_BUSY : MSG_ERROR;
  try {
    return fail_(msg);
  } catch (e2) {
    return ContentService.createTextOutput('{"ok":false,"error":"' + msg + '"}')
      .setMimeType(ContentService.MimeType.JSON);
  }
}

// Script lock with a friendly failure. Throws an error flagged busy, which the boundary turns into JSON.
function acquireLock_() {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (err) {
    var e = new Error('busy');
    e.busy = true;
    throw e;
  }
  return lock;
}

// Cache writes are best effort: a cache failure must never turn a stored write into an error.
function cachePut_(cache, key, value, ttl) {
  try {
    cache.put(key, value, ttl);
  } catch (err) { /* ignore */ }
}

// RSVP sheet. Older sheets with a shorter header row get the missing header cells filled in.
// The tab is "RSVP" unless Script Property SHEET_NAME names an existing tab (for example "Sheet1"
// or "Form Responses 1"), so an older guest sheet can be used without renaming its tab.
function rsvpSheetName_() {
  var raw = PropertiesService.getScriptProperties().getProperty('SHEET_NAME');
  var name = typeof raw === 'string' ? raw.trim() : '';
  return name !== '' && name.length <= 100 && !hasControlChars_(name) ? name : SHEET_NAME;
}

function getSheet_() {
  return getNamedSheet_(rsvpSheetName_(), HEADERS);
}

function normalizeName_(name) {
  return String(name).trim().replace(/\s+/g, ' ').toLowerCase();
}

// Prefix an apostrophe when a cell would start a formula (= + - @) or leading whitespace/tab/CR,
// which some spreadsheet front-ends strip before interpreting the rest.
function neutralize_(s) {
  s = String(s === null || s === undefined ? '' : s);
  return /^[\s=+\-@]/.test(s) ? "'" + s : s;
}

// Cell value as text for every API output. neutralize_ prepends an apostrophe to values that would
// start a formula. Depending on how Sheets stores it, that apostrophe is either consumed (the cell
// reads back without it) or kept as a literal character. Strip it only when it is followed by a
// character neutralize_ guards against, so the output is the same in both cases and ordinary text
// such as "'Budi" is left alone. Row lookups (upsert) compare raw cell values and never use this.
// Known edge: guest text that itself begins with an apostrophe plus a guarded character loses it.
function plain_(v) {
  var s = v === null || v === undefined ? '' : String(v);
  return /^'[\s=+\-@]/.test(s) ? s.slice(1) : s;
}

function safeEqual_(a, b) {
  a = String(a || '');
  b = String(b || '');
  var diff = a.length ^ b.length;
  var len = Math.max(a.length, b.length);
  for (var i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

// Returns {label} for a valid admin token, else null. Compares against every configured
// hash and the legacy token without early exit. Never throws, never logs.
function resolveAdmin_(token) {
  if (typeof token !== 'string' || token === '') return null;
  var props = PropertiesService.getScriptProperties();
  var presented = hashKey_(token);
  var found = null;
  var map = null;
  try {
    map = JSON.parse(props.getProperty('ADMIN_TOKEN_HASHES') || 'null');
  } catch (err) {
    map = null;
  }
  if (map && typeof map === 'object' && !Array.isArray(map)) {
    var labels = Object.keys(map);
    for (var i = 0; i < labels.length; i++) {
      var label = labels[i];
      if (!ADMIN_LABEL_RE.test(label) || label === 'legacy' || typeof map[label] !== 'string') continue;
      if (safeEqual_(presented, map[label]) && found === null) found = label;
    }
  }
  var expected = props.getProperty('ADMIN_TOKEN');
  var legacyOk = !!expected && safeEqual_(token, expected);
  if (legacyOk && found === null) found = 'legacy';
  return found === null ? null : { label: found };
}

function hashKey_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s);
  return Utilities.base64EncodeWebSafe(bytes);
}

function rowToItem_(row, rowNumber) {
  var ts = row[COL.TS - 1];
  return {
    name: plain_(row[COL.NAME - 1]),
    attendance: plain_(row[COL.ATT - 1]),
    guests: Number(row[COL.GUESTS - 1]) || 0,
    message: plain_(row[COL.MSG - 1]),
    createdAt: ts instanceof Date ? ts.toISOString() : plain_(ts),
    _row: rowNumber
  };
}

// ---------- GET ----------

function isHidden_(status) {
  return String(status || '').trim().toLowerCase() === 'hidden';
}

// Public wishes. Reads the sheet backwards in blocks of GET_BLOCK_ROWS rows and only the public
// columns, so cost depends on the page size, not on the total number of RSVPs.
function doGet(e) {
  try {
    return doGetImpl_(e);
  } catch (err) {
    return errorOut_(err);
  }
}

function doGetImpl_(e) {
  var p = (e && e.parameter) || {};
  var limit = parseInt(p.limit, 10);
  if (isNaN(limit)) limit = DEFAULT_LIMIT;
  limit = Math.min(MAX_LIMIT, Math.max(1, limit));

  var sh = getSheet_();
  var last = sh.getLastRow();
  var before = parseInt(p.before, 10);
  var row = isNaN(before) || before > last + 1 ? last : before - 1; // last row to consider
  var items = [];
  var nextBefore = null;
  var hasMore = false;

  while (row >= 2 && !hasMore) {
    var from = Math.max(2, row - GET_BLOCK_ROWS + 1);
    var data = sh.getRange(from, 1, row - from + 1, PUBLIC_COLS).getValues();
    for (var i = data.length - 1; i >= 0; i--) {
      if (isHidden_(data[i][COL.STATUS - 1])) continue;
      if (items.length === limit) {
        hasMore = true;
        break;
      }
      var item = rowToItem_(data[i], from + i);
      nextBefore = String(item._row);
      delete item._row;
      items.push(item);
    }
    row = from - 1;
  }
  if (!hasMore) nextBefore = null;

  return jsonOut_({
    items: items,
    hasMore: hasMore,
    nextBefore: nextBefore,
    meta: { version: VERSION, features: featureList_() }
  });
}

function giftEnabled_() {
  return PropertiesService.getScriptProperties().getProperty('GIFT_ENABLED') !== 'false';
}

function featureList_() {
  var list = FEATURES.slice();
  if (giftEnabled_()) list.push('gift');
  return list;
}

// ---------- POST ----------

function doPost(e) {
  try {
    return doPostImpl_(e);
  } catch (err) {
    return errorOut_(err);
  }
}

function doPostImpl_(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '');
  } catch (err) {
    return fail_('Permintaan tidak valid.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail_('Permintaan tidak valid.');

  if (body.action === 'gift_submit') {
    return handleGiftSubmit_(body);
  }
  if (body.action) {
    return handleAdmin_(body);
  }
  return handleRsvp_(body);
}

// RSVP ownership. A browser may send an optional random secret `owner` (stored only in that
// browser). The server keeps its hash next to the row. A later update of the same name is accepted
// only with the same secret. Rows without an owner (legacy rows, clients that send none) stay
// updatable by anyone, exactly as before.
function ownerHashOf_(owner) {
  if (owner === undefined || owner === null || owner === '') return '';
  if (typeof owner !== 'string' || !OWNER_RE.test(owner)) return null; // malformed
  return 'o1:' + hashKey_('owner:' + owner);
}

function handleRsvp_(body) {
  if (body.website !== undefined && body.website !== null && String(body.website).trim() !== '') {
    return jsonOut_({ ok: true, updated: false }); // honeypot: pretend success
  }

  var name = String(body.name === undefined || body.name === null ? '' : body.name).trim().replace(/\s+/g, ' ');
  var attendance = String(body.attendance || '');
  var message = String(body.message === undefined || body.message === null ? '' : body.message).trim();

  if (name.length < 2 || name.length > 80) return fail_('Nama harus 2 sampai 80 karakter.');
  if (hasControlChars_(name)) return fail_('Nama mengandung karakter yang tidak diperbolehkan.');
  if (ATTENDANCE.indexOf(attendance) === -1) return fail_('Status kehadiran tidak valid.');
  var guests = Number(body.guests === undefined || body.guests === null || body.guests === '' ? 0 : body.guests);
  if (!isFinite(guests) || Math.floor(guests) !== guests || guests < 0 || guests > 10) {
    return fail_('Jumlah tamu harus 0 sampai 10.');
  }
  if (attendance === 'tidak_hadir') guests = 0;
  if (message.length > 500) return fail_('Ucapan maksimal 500 karakter.');
  // Keep line breaks and tabs, drop other control characters.
  message = message.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  var ownerHash = ownerHashOf_(body.owner);
  if (ownerHash === null) return fail_('Permintaan tidak valid.');

  var key = normalizeName_(name);
  var rowKey = 'k1:' + hashKey_(key);
  var cache = CacheService.getScriptCache();
  var lock = acquireLock_();
  try {
    var nameKey = 'rl_n_' + hashKey_(key);
    if (cache.get(nameKey)) return fail_('Terlalu cepat. Coba lagi sebentar lagi.');
    var minute = Math.floor(Date.now() / 60000);
    var globalKey = 'rl_g_' + minute;
    var count = parseInt(cache.get(globalKey) || '0', 10);
    if (count >= GLOBAL_RATE_MAX) return fail_(MSG_BUSY);

    var sh = getSheet_();
    var last = sh.getLastRow();
    var foundRow = -1;
    var oldOwner = '';
    if (last >= 2) {
      // Key and Owner only. Matches the hashed key, or a legacy raw key (also as stored after neutralizing).
      var keys = sh.getRange(2, COL.KEY, last - 1, 2).getValues();
      var legacyNeutral = neutralize_(key);
      for (var i = keys.length - 1; i >= 0; i--) {
        var kv = String(keys[i][0]);
        if (kv === rowKey || kv === key || kv === legacyNeutral) {
          foundRow = i + 2;
          oldOwner = String(keys[i][1] || '');
          break;
        }
      }
    }
    if (foundRow > 0 && oldOwner !== '' && oldOwner !== ownerHash) return fail_(MSG_OWNER);

    var rowValues = [
      new Date(),
      neutralize_(name),
      attendance,
      guests,
      neutralize_(message),
      'approved',
      rowKey,
      oldOwner || ownerHash
    ];
    var updated = false;
    if (foundRow > 0) {
      var oldStatus = sh.getRange(foundRow, COL.STATUS).getValue() || 'approved';
      rowValues[COL.STATUS - 1] = oldStatus; // keep moderation decision
      sh.getRange(foundRow, 1, 1, HEADERS.length).setValues([rowValues]);
      updated = true;
    } else {
      sh.appendRow(rowValues);
    }

    cachePut_(cache, nameKey, '1', NAME_RATE_SECONDS);
    cachePut_(cache, globalKey, String(count + 1), 60);
    return jsonOut_({ ok: true, updated: updated });
  } finally {
    lock.releaseLock();
  }
}

// ---------- admin ----------
function adminDenied_(token) {
  var cache = CacheService.getScriptCache();
  var now = Date.now();
  var presented = typeof token === 'string' ? token : '';
  var fp = hashKey_('fp:' + presented).slice(0, 16);
  var until = parseInt(cache.get('rl_ab_' + fp) || '0', 10);
  if (until > now) return fail_('Terlalu banyak percobaan.');
  var n = parseInt(cache.get('rl_af_' + fp) || '0', 10) + 1;
  cache.put('rl_af_' + fp, String(n), ADMIN_FAIL_TTL);
  var auKey = 'rl_au_' + Math.floor(now / 60000);
  var au = parseInt(cache.get(auKey) || '0', 10) + 1;
  cache.put(auKey, String(au), 60);
  if (au > ADMIN_UNAUTH_BUDGET) Utilities.sleep(1000);
  if (n >= ADMIN_FAIL_FREE) {
    var windowSec = Math.min(Math.pow(2, n - ADMIN_FAIL_FREE) * ADMIN_BACKOFF_BASE, ADMIN_BACKOFF_MAX);
    cache.put('rl_ab_' + fp, String(now + windowSec * 1000), Math.ceil(windowSec));
    return fail_('Terlalu banyak percobaan.');
  }
  return fail_('Akses ditolak.');
}
function handleAdmin_(body) {
  // Throttle design: a valid token is ALWAYS accepted and never consults a failure counter,
  // so other people's failures cannot lock out administrators. Failures are throttled per
  // fingerprint of the presented token (never stored/logged in full) with exponential backoff.
  // Apps Script exposes no reliable client IP, so a rotating-token attacker is limited only by
  // the bounded global slowdown plus the 32+ char token entropy.
  var admin = resolveAdmin_(body.token);
  if (!admin) return adminDenied_(body.token);
  if (typeof body.action === 'string' && body.action.indexOf('gift_') === 0) {
    return handleGiftAdmin_(body, admin);
  }
  var sh = getSheet_();
  var last = sh.getLastRow();
  var rows = last >= 2 ? sh.getRange(2, 1, last - 1, PUBLIC_COLS).getValues() : [];

  if (body.action === 'stats') {
    var stats = { ok: true, total: 0, hadir: 0, tidak_hadir: 0, ragu: 0, guests: 0, hidden: 0 };
    rows.forEach(function (r) {
      stats.total++;
      var att = String(r[COL.ATT - 1]);
      if (stats[att] !== undefined) stats[att]++;
      if (att === 'hadir') stats.guests += Number(r[COL.GUESTS - 1]) || 0;
      if (isHidden_(r[COL.STATUS - 1])) stats.hidden++;
    });
    return jsonOut_(stats);
  }

  if (body.action === 'export') {
    var out = rows.map(function (r, i) {
      var item = rowToItem_(r, i + 2);
      item.status = String(r[COL.STATUS - 1] || 'approved');
      item.row = item._row;
      delete item._row;
      return item;
    });
    return jsonOut_({ ok: true, items: out });
  }

  if (body.action === 'moderate') {
    var row = parseInt(body.row, 10);
    var status = String(body.status || '');
    if (isNaN(row) || row < 2 || row > last) return fail_('Baris tidak valid.');
    if (status !== 'hidden' && status !== 'approved') return fail_('Status tidak valid.');
    var lock = acquireLock_();
    try {
      sh.getRange(row, COL.STATUS).setValue(status);
    } finally {
      lock.releaseLock();
    }
    return jsonOut_({ ok: true, row: row, status: status });
  }

  return fail_('Aksi tidak dikenal.');
}

// ---------- gift confirmation ----------

function getNamedSheet_(name, headers) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
  } else {
    // Older sheets may have a shorter header row: fill only the missing header cells.
    var cur = sh.getRange(1, 1, 1, headers.length).getValues()[0] || [];
    var merged = [];
    var missing = false;
    for (var i = 0; i < headers.length; i++) {
      var has = cur[i] !== undefined && cur[i] !== null && String(cur[i]) !== '';
      merged.push(has ? cur[i] : headers[i]);
      if (!has) missing = true;
    }
    if (missing) sh.getRange(1, 1, 1, headers.length).setValues([merged]);
  }
  return sh;
}

function giftMethod_(id) {
  for (var i = 0; i < GIFT_METHODS.length; i++) {
    if (GIFT_METHODS[i].id === id) return GIFT_METHODS[i];
  }
  return null;
}

function hasControlChars_(s) {
  return /[\u0000-\u001F\u007F]/.test(s);
}

function giftText_(v) {
  return String(v === undefined || v === null ? '' : v).trim();
}

function toMillis_(ts) {
  if (ts instanceof Date) return ts.getTime();
  var n = Date.parse(String(ts));
  return isNaN(n) ? 0 : n;
}

// Returns {mime, ext} from magic bytes, or null.
function sniffImage_(b) {
  function at(i) { return (b[i] === undefined ? -1 : b[i] & 0xFF); }
  if (at(0) === 0xFF && at(1) === 0xD8 && at(2) === 0xFF) return { mime: 'image/jpeg', ext: 'jpg' };
  var png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  var isPng = true;
  for (var i = 0; i < png.length; i++) if (at(i) !== png[i]) isPng = false;
  if (isPng) return { mime: 'image/png', ext: 'png' };
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 &&
      at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

// Returns {error} or {bytes, mime, ext}.
function parseProof_(proof) {
  if (!proof || typeof proof !== 'object' || typeof proof.mime !== 'string' || typeof proof.data !== 'string') {
    return { error: 'Bukti transfer tidak valid.' };
  }
  var data = proof.data;
  if (data.length > Math.ceil(GIFT_PROOF_MAX_BYTES / 3) * 4 + 4) return { error: 'Bukti transfer terlalu besar (maksimal 400 KB).' };
  if (data.length < 8 || data.length % 4 !== 0 || !/^[A-Za-z0-9+\/]+={0,2}$/.test(data)) {
    return { error: 'Bukti transfer tidak valid.' };
  }
  var bytes;
  try {
    bytes = Utilities.base64Decode(data);
  } catch (err) {
    return { error: 'Bukti transfer tidak valid.' };
  }
  if (!bytes || bytes.length === 0) return { error: 'Bukti transfer tidak valid.' };
  if (bytes.length > GIFT_PROOF_MAX_BYTES) return { error: 'Bukti transfer terlalu besar (maksimal 400 KB).' };
  var kind = sniffImage_(bytes);
  if (!kind || kind.mime !== proof.mime) return { error: 'Bukti transfer harus berupa gambar JPEG, PNG, atau WebP.' };
  return { bytes: bytes, mime: kind.mime, ext: kind.ext };
}

function getProofFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('GIFT_PROOF_FOLDER_ID');
  if (id) return DriveApp.getFolderById(id);
  var folder = DriveApp.createFolder(GIFT_PROOF_FOLDER_NAME);
  props.setProperty('GIFT_PROOF_FOLDER_ID', folder.getId());
  return folder;
}

// Moves a proof file to the Drive trash. Returns true on success, never throws.
function trashQuietly_(fileId) {
  try {
    DriveApp.getFileById(fileId).setTrashed(true);
    return true;
  } catch (err) {
    return false;
  }
}

function handleGiftSubmit_(body) {
  if (!giftEnabled_()) return fail_('Fitur konfirmasi hadiah belum tersedia.');
  if (body.website !== undefined && body.website !== null && String(body.website).trim() !== '') {
    return jsonOut_({ ok: true, duplicate: false }); // honeypot: pretend success
  }

  var name = giftText_(body.name);
  var guest = giftText_(body.guest);
  var reference = giftText_(body.reference);
  if (hasControlChars_(name) || hasControlChars_(guest) || hasControlChars_(reference)) {
    return fail_('Data mengandung karakter yang tidak diperbolehkan.');
  }
  name = name.replace(/\s+/g, ' ');
  guest = guest.replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80) return fail_('Nama pengirim harus 2 sampai 80 karakter.');
  if (guest.length > 80) return fail_('Nama tamu maksimal 80 karakter.');
  var method = typeof body.method === 'string' ? giftMethod_(body.method) : null;
  if (!method) return fail_('Metode hadiah tidak valid.');

  var amount = '';
  if (body.amount !== undefined && body.amount !== null && body.amount !== '') {
    var rawAmount = typeof body.amount === 'string' ? body.amount.trim() : body.amount;
    if (typeof rawAmount === 'string' ? !/^\d{1,12}$/.test(rawAmount) : (typeof rawAmount !== 'number' || Math.floor(rawAmount) !== rawAmount)) {
      return fail_('Nominal harus berupa angka bulat.');
    }
    amount = Number(rawAmount);
    if (!isFinite(amount) || amount < 1 || amount > GIFT_AMOUNT_MAX) return fail_('Nominal tidak valid.');
  }
  if (reference.length > 60 || !/^[A-Za-z0-9 ._\/-]*$/.test(reference)) {
    return fail_('Referensi maksimal 60 karakter (huruf, angka, spasi, titik, garis, garis miring).');
  }
  if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.id)) {
    return fail_('ID permintaan tidak valid.');
  }
  var proof = null;
  if (body.proof !== undefined && body.proof !== null) {
    proof = parseProof_(body.proof);
    if (proof.error) return fail_(proof.error);
  }

  var nameKey = hashKey_(normalizeName_(name));
  var idemKey = hashKey_(body.id);
  var txnKey = reference === '' ? '' : hashKey_(method.id + '|' + reference.replace(/\s+/g, '').toLowerCase());
  var proofHash = proof ? hashKey_(proof.bytes) : '';
  var cache = CacheService.getScriptCache();
  var lock = acquireLock_();
  try {
    var sh = getNamedSheet_(GIFT_SHEET, GIFT_HEADERS);
    var last = sh.getLastRow();
    var now = Date.now();
    var flag = '';
    // The daily cap is counted from the sheet itself (UTC day). CacheService values live at most
    // 6 hours, so a cache counter could not enforce a per-day limit.
    var dayStart = now - (now % 86400000);
    var dayCount = 0;
    if (last >= 2) {
      var data = sh.getRange(2, 1, last - 1, GIFT_HEADERS.length).getValues();
      for (var i = data.length - 1; i >= 0; i--) {
        var r = data[i];
        if (toMillis_(r[GC.TS - 1]) >= dayStart) dayCount++;
        if (r[GC.IDEM - 1] === idemKey) return jsonOut_({ ok: true, duplicate: true });
        var rTxn = String(r[GC.TXN - 1] || '');
        var rProof = String(r[GC.PROOFHASH - 1] || '');
        // Accidental double submit (reload, new id within seconds): collapse, store nothing.
        if (now - toMillis_(r[GC.TS - 1]) < GIFT_DOUBLE_SUBMIT_MS &&
            r[GC.NAME_KEY - 1] === nameKey && r[GC.METHOD - 1] === method.id &&
            String(r[GC.AMOUNT - 1]) === String(amount) && rTxn === txnKey && rProof === proofHash) {
          return jsonOut_({ ok: true, duplicate: true });
        }
        // Same transaction reference or same proof image: store, but flag for the admin.
        if ((txnKey !== '' && rTxn === txnKey) || (proofHash !== '' && rProof === proofHash)) flag = 'possible_duplicate';
      }
    }

    var nameRlKey = 'rl_gn_' + hashKey_(nameKey);
    if (cache.get(nameRlKey)) return fail_('Terlalu cepat. Coba lagi sebentar lagi.');
    var minuteKey = 'rl_gg_' + Math.floor(now / 60000);
    var minuteCount = parseInt(cache.get(minuteKey) || '0', 10);
    if (minuteCount >= GIFT_GLOBAL_RATE_MAX) return fail_(MSG_BUSY);
    if (dayCount >= GIFT_DAILY_MAX) return fail_('Batas konfirmasi harian tercapai. Coba lagi besok.');

    var giftId = Utilities.getUuid();
    var fileId = '';
    try {
      if (proof) {
        var folder = getProofFolder_();
        var blob = Utilities.newBlob(proof.bytes, proof.mime, giftId + '.' + proof.ext);
        fileId = folder.createFile(blob).getId();
      }
      sh.appendRow([
        giftId,
        new Date(now),
        neutralize_(name),
        neutralize_(guest),
        method.id,
        amount,
        neutralize_(reference),
        fileId,
        'Pending',
        '',
        '',
        nameKey,
        idemKey,
        txnKey,
        proofHash,
        flag
      ]);
    } catch (err) {
      // Atomicity: no row was written, so the proof file must not stay behind as an orphan.
      if (fileId) trashQuietly_(fileId);
      throw err;
    }

    cachePut_(cache, nameRlKey, '1', GIFT_NAME_RATE_SECONDS);
    cachePut_(cache, minuteKey, String(minuteCount + 1), 60);
    return jsonOut_({ ok: true, duplicate: false });
  } finally {
    lock.releaseLock();
  }
}

function findGiftRow_(sh, id) {
  if (typeof id !== 'string' || id === '') return -1;
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var ids = sh.getRange(2, GC.ID, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] === id) return i + 2;
  }
  return -1;
}

function handleGiftAdmin_(body, admin) {
  var sh = getNamedSheet_(GIFT_SHEET, GIFT_HEADERS);

  if (body.action === 'gift_list') {
    // Paginated newest first: optional `limit` (1..500, default 200) and `before` (cursor from nextBefore).
    var last = sh.getLastRow();
    var gLimit = parseInt(body.limit, 10);
    if (isNaN(gLimit)) gLimit = GIFT_LIST_DEFAULT;
    gLimit = Math.min(GIFT_LIST_MAX, Math.max(1, gLimit));
    var gBefore = parseInt(body.before, 10);
    var gEnd = isNaN(gBefore) || gBefore > last + 1 ? last : gBefore - 1;
    var gFrom = Math.max(2, gEnd - gLimit + 1);
    var rows = gEnd >= 2 ? sh.getRange(gFrom, 1, gEnd - gFrom + 1, GIFT_HEADERS.length).getValues() : [];
    var gHasMore = gEnd >= 2 && gFrom > 2;
    var items = [];
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      var m = giftMethod_(String(r[GC.METHOD - 1]));
      var ts = r[GC.TS - 1];
      var at = r[GC.STATUS_AT - 1];
      var amt = r[GC.AMOUNT - 1];
      items.push({
        id: plain_(r[GC.ID - 1]),
        name: plain_(r[GC.NAME - 1]),
        guest: plain_(r[GC.GUEST - 1]),
        method: plain_(r[GC.METHOD - 1]),
        methodLabel: m ? m.label : '',
        accountMasked: m ? '\u2022\u2022\u2022\u2022 ' + m.last4 : '',
        amount: amt === '' || amt === null || amt === undefined ? null : Number(amt),
        reference: plain_(r[GC.REF - 1]),
        createdAt: ts instanceof Date ? ts.toISOString() : plain_(ts),
        status: plain_(r[GC.STATUS - 1]) || 'Pending',
        statusAt: at instanceof Date ? at.toISOString() : plain_(at),
        reviewer: plain_(r[GC.REVIEWER - 1]),
        hasProof: plain_(r[GC.PROOF - 1]) !== '',
        possibleDuplicate: plain_(r[GC.FLAG - 1]) === 'possible_duplicate'
      });
    }
    return jsonOut_({
      ok: true,
      admin: admin.label,
      items: items,
      hasMore: gHasMore,
      nextBefore: gHasMore ? String(gFrom) : null
    });
  }

  if (body.action === 'gift_status') {
    var status = String(body.status || '');
    if (GIFT_STATUSES.indexOf(status) === -1) return fail_('Status tidak valid.');
    var reviewer = typeof body.reviewer === 'string' ? body.reviewer.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 30) : '';
    // Named admins: the server-resolved label is authoritative. Legacy keeps the client label.
    if (admin.label !== 'legacy') reviewer = admin.label;
    var reviewerCell = neutralize_(reviewer);
    var lock = acquireLock_();
    try {
      var row = findGiftRow_(sh, body.id);
      if (row < 0) return fail_('Data tidak ditemukan.');
      var from = String(sh.getRange(row, GC.STATUS).getValue() || 'Pending');
      if (from === status) return fail_('Status sudah sama.');
      var when = new Date();
      sh.getRange(row, GC.STATUS).setValue(status);
      sh.getRange(row, GC.STATUS_AT).setValue(when);
      sh.getRange(row, GC.REVIEWER).setValue(reviewerCell);
      getNamedSheet_(AUDIT_SHEET, AUDIT_HEADERS).appendRow([when, body.id, from, status, reviewerCell]);
      // Report what the server actually stored, so the client never shows its own typed label.
      return jsonOut_({ ok: true, id: body.id, status: status, reviewer: reviewer, statusAt: when.toISOString() });
    } finally {
      lock.releaseLock();
    }
  }

  if (body.action === 'gift_proof') {
    var prow = findGiftRow_(sh, body.id);
    if (prow < 0) return fail_('Bukti tidak tersedia.');
    var fileId = plain_(sh.getRange(prow, GC.PROOF).getValue());
    if (!fileId) return fail_('Bukti tidak tersedia.');
    try {
      var blob = DriveApp.getFileById(fileId).getBlob();
      return jsonOut_({
        ok: true,
        mime: blob.getContentType(),
        data: Utilities.base64Encode(blob.getBytes()),
        expiresInSeconds: 60
      });
    } catch (err) {
      return fail_('Bukti tidak tersedia.');
    }
  }

  if (body.action === 'gift_purge') {
    // Dry run unless the boolean false is sent explicitly.
    return jsonOut_(purgeProofs_(body.dryRun !== false, admin.label));
  }

  return fail_('Aksi tidak dikenal.');
}

// Proposal only, the owner decides the final retention period (see backend/PRIVACY-RETENTION.md).
var GIFT_RETENTION_DEFAULT_DAYS = 90;
var GIFT_PURGE_BATCH = 50;

function giftRetentionDays_() {
  var raw = PropertiesService.getScriptProperties().getProperty('GIFT_PROOF_RETENTION_DAYS');
  if (typeof raw !== 'string' || !/^\d{1,4}$/.test(raw.trim())) return GIFT_RETENTION_DEFAULT_DAYS;
  var n = parseInt(raw.trim(), 10);
  return n >= 1 && n <= 3650 ? n : GIFT_RETENTION_DEFAULT_DAYS;
}

// Trashes proof files of Verified/Rejected gifts older than the retention period.
// Never touches Pending rows, never deletes sheet rows. Audit rows hold only the opaque gift id.
function purgeProofs_(dryRun, label) {
  var days = giftRetentionDays_();
  var sh = getNamedSheet_(GIFT_SHEET, GIFT_HEADERS);
  var cutoff = Date.now() - days * 86400000;
  function eligibleRows_() {
    var last = sh.getLastRow();
    var out = [];
    if (last < 2) return out;
    var data = sh.getRange(2, 1, last - 1, GIFT_HEADERS.length).getValues();
    for (var i = 0; i < data.length; i++) {
      var r = data[i];
      var st = plain_(r[GC.STATUS - 1]);
      if (st !== 'Verified' && st !== 'Rejected') continue;
      if (plain_(r[GC.PROOF - 1]) === '') continue;
      var at = toMillis_(r[GC.STATUS_AT - 1]);
      if (!at || at >= cutoff) continue;
      out.push({ row: i + 2, id: plain_(r[GC.ID - 1]), fileId: plain_(r[GC.PROOF - 1]) });
    }
    return out;
  }
  if (dryRun) return { ok: true, dryRun: true, retentionDays: days, eligible: eligibleRows_().length };
  var lock = acquireLock_();
  try {
    var list = eligibleRows_().slice(0, GIFT_PURGE_BATCH);
    var purged = 0;
    var failed = 0;
    var audit = null; // opened once, only if something is purged
    for (var k = 0; k < list.length; k++) {
      if (!trashQuietly_(list[k].fileId)) {
        failed++;
        continue;
      }
      sh.getRange(list[k].row, GC.PROOF).setValue('');
      if (!audit) audit = getNamedSheet_(AUDIT_SHEET, AUDIT_HEADERS);
      audit.appendRow([new Date(), list[k].id, 'proof', 'purged', label]);
      purged++;
    }
    return { ok: true, dryRun: false, retentionDays: days, purged: purged, failed: failed };
  } finally {
    lock.releaseLock();
  }
}

// OPTIONAL. Only runs if the owner installs a time-driven trigger manually. Off by default.
function purgeExpiredProofs() {
  return purgeProofs_(false, 'trigger');
}