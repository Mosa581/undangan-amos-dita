#!/usr/bin/env node
// Runner for a SEPARATE Apps Script TEST deployment (copied sheet, private test Drive folder).
// Not executed by the agent: it needs a real test deployment. Node 18+, no dependencies.
// Config comes from process.env only: TEST_URL, ADMIN_TOKEN. Output never contains the token,
// the URL, response bodies, guest names or proof data. Case numbers match
// backend/apps-script/TEST-PLAN.md.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const SCRIPT_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/([A-Za-z0-9_-]+)\/exec$/;
const ECHO_URL_RE = /^https:\/\/script\.googleusercontent\.com\/macros\/echo\?/;

function deploymentId(u) {
  const m = SCRIPT_URL_RE.exec(String(u || ''));
  return m ? m[1] : null;
}

// Throws unless testUrl is a well-formed Apps Script URL that is not the live deployment.
export function assertSafeTarget(testUrl, liveUrl) {
  if (typeof testUrl !== 'string' || testUrl === '') throw new Error('TEST_URL is not set.');
  const id = deploymentId(testUrl);
  if (!id) {
    if (ECHO_URL_RE.test(testUrl)) return true;
    throw new Error('TEST_URL must be https://script.google.com/macros/s/<id>/exec.');
  }
  const liveId = deploymentId(liveUrl);
  if (liveId && id === liveId) throw new Error('TEST_URL is the live deployment. Refusing.');
  return true;
}

export function readLiveUrl() {
  const html = readFileSync(ROOT + 'Web.html', 'utf8');
  const m = /const APPS_SCRIPT_URL\s*=\s*'([^']+)'/.exec(html);
  return m ? m[1] : '';
}

// 1x1 transparent PNG, built in. Never a real photo.
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const CASES = [
  ['T01', 'public GET has no gift data, features include gift'],
  ['T02', 'valid gift submit accepted'],
  ['T03', 'invalid sender name rejected'],
  ['T04', 'invalid method rejected'],
  ['T05', 'invalid amount rejected'],
  ['T06', 'invalid reference rejected'],
  ['T07', 'submit with 1x1 PNG proof accepted, no link in response (Drive sharing: manual)'],
  ['T08', 'gift_proof via admin returns base64, no URL'],
  ['T09', 'wrong and missing token rejected'],
  ['T10', 'many wrong tokens, then valid token still works'],
  ['T11', 'repeated failures with same wrong token back off (manual)'],
  ['T12', 'same idempotency id returns duplicate:true'],
  ['T13', 'repeated legitimate gift stored (needs --slow, waits over 30 s)'],
  ['T14', 'same reference by two senders flagged (manual)'],
  ['T15', 'double submit within 8 s collapsed (manual)'],
  ['T16', 'named admin label in GiftAudit (manual)'],
  ['T17', 'purge dry run returns dryRun:true and eligible number'],
  ['T18', 'purge execution (manual)'],
  ['T19', 'Pending rows never purged (manual)'],
  ['T20', 'GIFT_ENABLED=false (manual)']
];

async function main(argv) {
  if (argv.includes('--list')) {
    for (const [n, d] of CASES) console.log(n + ' ' + d);
    return 0;
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: TEST_URL=<test deployment /exec> ADMIN_TOKEN=<test token> node tools/test-real-backend.mjs [--slow] [--list]');
    console.log('Targets a SEPARATE test deployment only. See backend/apps-script/TEST-PLAN.md.');
    return 0;
  }
  const url = process.env.TEST_URL;
  const token = process.env.ADMIN_TOKEN;
  try {
    assertSafeTarget(url, readLiveUrl());
  } catch (e) {
    console.error('Refused: ' + e.message);
    return 2;
  }
  if (!token) {
    console.error('Refused: ADMIN_TOKEN is not set.');
    return 2;
  }
  const slow = argv.includes('--slow');

  async function post(body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow'
    });
    try { return await res.json(); } catch (e) { return { ok: false, error: 'non-json' }; }
  }
  const uid = () => crypto.randomUUID();
  const gift = (extra) => ({ action: 'gift_submit', id: uid(), name: 'ZZ-Test ' + uid().slice(0, 6), method: 'bri', ...extra });
  const randTok = () => crypto.randomBytes(24).toString('base64url');

  let failed = 0;
  const report = (n, ok, note) => {
    if (!ok) failed++;
    console.log((ok ? 'PASS ' : 'FAIL ') + n + (note ? ' ' + note : ''));
  };
  const run = async (n, fn) => {
    try { report(n, !!(await fn())); } catch (e) { report(n, false, '(request error)'); }
  };

  let proofGiftId = null;
  let proofName = null;

  await run('T01', async () => {
    const res = await fetch(url, { redirect: 'follow' });
    const text = await res.text();
    const j = JSON.parse(text);
    return j.meta && Array.isArray(j.meta.features) && j.meta.features.includes('gift') &&
      !/accountMasked|"amount"|ProofFileId|gift_/i.test(text);
  });
  await run('T02', async () => (await post(gift({ amount: 100000 }))).ok === true);
  await run('T03', async () => (await post(gift({ name: 'A' }))).ok === false);
  await run('T04', async () => (await post(gift({ method: 'nope' }))).ok === false);
  await run('T05', async () => (await post(gift({ amount: -5 }))).ok === false);
  await run('T06', async () => (await post(gift({ reference: 'bad<script>' }))).ok === false);
  await run('T07', async () => {
    proofName = 'ZZ-Test ' + uid().slice(0, 6);
    const r = await post(gift({ name: proofName, proof: { mime: 'image/png', data: TINY_PNG } }));
    return r.ok === true && !/drive\.google|https?:\/\//i.test(JSON.stringify(r));
  });
  await run('T09', async () => {
    const a = await post({ action: 'gift_list', token: randTok() });
    const b = await post({ action: 'gift_list' });
    const c = await post({ action: 'gift_proof', id: 'x', token: randTok() });
    return a.ok === false && b.ok === false && c.ok === false;
  });
  await run('T10', async () => {
    for (let i = 0; i < 8; i++) await post({ action: 'gift_list', token: randTok() });
    return (await post({ action: 'gift_list', token })).ok === true;
  });
  await run('T08', async () => {
    const list = await post({ action: 'gift_list', token });
    const row = (list.items || []).find((x) => x.name === proofName && x.hasProof);
    if (!row) return false;
    proofGiftId = row.id;
    const p = await post({ action: 'gift_proof', id: proofGiftId, token });
    return p.ok === true && typeof p.data === 'string' && p.data.length > 0 &&
      p.expiresInSeconds === 60 && !('url' in p) && !/https?:\/\//i.test(JSON.stringify({ ...p, data: '' }));
  });
  await run('T12', async () => {
    const g = gift({ amount: 5000 });
    const first = await post(g);
    const second = await post(g);
    return first.ok === true && second.ok === true && second.duplicate === true;
  });
  if (slow) {
    await run('T13', async () => {
      const name = 'ZZ-Test ' + uid().slice(0, 6);
      const a = await post({ action: 'gift_submit', id: uid(), name, method: 'bri', amount: 7000 });
      await new Promise((r) => setTimeout(r, 35000));
      const b = await post({ action: 'gift_submit', id: uid(), name, method: 'bri', amount: 7000 });
      return a.ok === true && b.ok === true && b.duplicate === false;
    });
  } else {
    console.log('SKIP T13 (use --slow)');
  }
  await run('T17', async () => {
    const r = await post({ action: 'gift_purge', token });
    return r.ok === true && r.dryRun === true && typeof r.eligible === 'number';
  });

  console.log('Manual cases not covered here: T11, T14, T15, T16, T18, T19, T20 (see TEST-PLAN.md).');
  console.log(failed === 0 ? 'Automated cases passed.' : 'Failed cases: ' + failed);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}
