// Admin gift review E2E (FEAT-003): admin.html. Jalankan: node tests/e2e/admin.e2e.mjs (butuh server statis di BASE_URL).
// Semua Apps Script di-mock; tidak ada trafik ke endpoint live.
import assert from 'node:assert/strict';
import { VIEWPORTS, BASE_URL, launch, newPage, closeAll, hasHorizontalOverflow } from './helpers.mjs';

const results = [];
const GOOD = 'good-token-123';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const XSS = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>"\'';

const baseItems = () => [
  { id: 'g1', name: 'Budi Santoso', guest: 'Budi', method: 'bri', methodLabel: 'Bank BRI', accountMasked: '•••• 0503', amount: 500000, reference: 'REF-1', createdAt: '2027-05-01T03:00:00.000Z', status: 'Pending', statusAt: '', reviewer: '', hasProof: true },
  { id: 'g2', name: 'Sari', guest: '', method: 'bca', methodLabel: 'Bank BCA', accountMasked: '•••• 2009', amount: null, reference: '', createdAt: '2027-05-02T03:00:00.000Z', status: 'Verified', statusAt: '2027-05-03T03:00:00.000Z', reviewer: 'Ani', hasProof: false },
  { id: 'g3', name: 'Dewi', guest: 'Dewi A', method: 'bri', methodLabel: 'Bank BRI', accountMasked: '•••• 0503', amount: 25000, reference: '', createdAt: '2027-05-04T03:00:00.000Z', status: 'Rejected', statusAt: '2027-05-05T03:00:00.000Z', reviewer: '', hasProof: false }
];

function server(page, items = baseItems(), extra = {}) {
  page.state.onPost = ({ body }) => {
    const b = JSON.parse(body);
    if (b.token !== GOOD) return { status: 200, json: { ok: false, error: 'Akses ditolak.' } };
    if (b.action === 'gift_list') return { status: 200, json: { ok: true, items } };
    if (b.action === 'gift_status') {
      if (extra.statusError) return { status: 200, json: { ok: false, error: extra.statusError } };
      return { status: 200, json: { ok: true, id: b.id, status: b.status } };
    }
    if (b.action === 'gift_proof') return { status: 200, json: { ok: true, mime: 'image/png', data: PNG, expiresInSeconds: 60 } };
    return { status: 200, json: { ok: false, error: 'Aksi tidak dikenal.' } };
  };
}
const bodies = page => page.state.posts.map(p => JSON.parse(p.body));

async function test(vp, name, fn, browser) {
  const label = `[${vp.name}] ${name}`;
  let page;
  try {
    page = await newPage(browser, vp);
    page.on('dialog', d => d.accept());
    await fn(page, vp);
    assert.deepEqual(page.state.errors, [], 'console/page errors');
    for (const p of page.state.posts) assert.ok(/^script\.google(usercontent)?\.com$/.test(p.url.hostname));
    results.push({ label, ok: true });
    console.log('PASS ' + label);
  } catch (err) {
    results.push({ label, ok: false });
    console.log('FAIL ' + label + '\n     ' + String(err.message).split('\n').join('\n     '));
  } finally {
    if (page) await closeAll(page).catch(() => {});
  }
}

async function open(page) { await page.goto(`${BASE_URL}/admin.html`, { waitUntil: 'load' }); }
async function login(page, token = GOOD, remember = false) {
  await page.fill('#token', token);
  if (remember) await page.check('#remember');
  await page.click('#login-btn');
}
async function loggedIn(page) {
  await open(page);
  await login(page);
  await page.locator('#rows li').first().waitFor();
}
const rowText = (page, id) => page.locator(`#rows li[data-id="${id}"]`).innerText();

const tests = [
  ['noindex, tanpa sumber eksternal, tanpa token di HTML/localStorage', async page => {
    await open(page);
    assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex, nofollow');
    assert.equal(await page.locator('meta[name=referrer]').getAttribute('content'), 'no-referrer');
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    assert.ok(csp.includes("default-src 'none'") && csp.includes("form-action 'none'") && csp.includes('img-src \'self\' blob: data:'));
    const refs = await page.evaluate(() => [...document.querySelectorAll('script[src],link[href],img[src],iframe[src]')].map(e => e.getAttribute('src') || e.getAttribute('href')));
    for (const r of refs) assert.ok(!/^(https?:)?\/\//.test(r) && !r.startsWith('data:') || r === 'data:,', 'eksternal: ' + r);
    const html = await (await fetch(`${BASE_URL}/admin.html`)).text();
    assert.ok(!html.includes(GOOD));
    assert.ok(!/token\s*[:=]\s*['"][A-Za-z0-9_-]{8,}['"]/.test(html), 'token hardcoded');
    const pw = page.locator('#token');
    assert.equal(await pw.getAttribute('type'), 'password');
    assert.equal(await pw.getAttribute('autocomplete'), 'off');
    await login(page, 'salah');
    await page.waitForFunction(() => document.getElementById('status').textContent.length > 0 && !document.getElementById('status').textContent.startsWith('Memuat'));
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    assert.equal(page.url().includes('token'), false);
  }],
  ['tidak ada request sebelum login', async page => {
    server(page);
    await open(page);
    await page.waitForTimeout(300);
    assert.equal(page.state.posts.length, 0);
    assert.equal(page.state.gets.length, 0);
    assert.equal(await page.locator('#list-panel').isHidden(), true);
  }],
  ['token salah -> Akses ditolak. tanpa baris', async page => {
    server(page);
    await open(page);
    await login(page, 'salah');
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Akses ditolak.');
    assert.equal(await page.locator('#rows li').count(), 0);
    assert.equal(await page.locator('#list-panel').isHidden(), true);
    assert.equal(await page.locator('#login-panel').isVisible(), true);
    assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  }],
  ['daftar terotorisasi menampilkan semua kolom, tanpa nomor rekening penuh', async page => {
    server(page);
    await open(page);
    await login(page);
    await page.locator('#rows li').first().waitFor();
    assert.equal(await page.locator('#rows li').count(), 3);
    const t1 = await rowText(page, 'g1');
    for (const s of ['Budi Santoso', 'Budi', 'Bank BRI', '•••• 0503', 'Rp 500.000', 'REF-1', 'Pending', 'WIB']) assert.ok(t1.includes(s), s + ' | ' + t1);
    assert.ok(/lihat bukti/i.test(t1));
    const t2 = await rowText(page, 'g2');
    assert.ok(t2.includes('Rp') === false && t2.includes('Nominal: -'), t2);
    assert.ok(t2.includes('Ani') && t2.includes('Verified') && !/lihat bukti/i.test(t2));
    const dom = await page.evaluate(() => document.documentElement.outerHTML);
    assert.ok(!dom.includes('708201003800503') && !dom.includes('5865612009'));
    assert.match(await page.locator('#counts').innerText(), /Pending: 1 \| Verified: 1 \| Rejected: 1/);
    const sent = bodies(page);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], { action: 'gift_list', token: GOOD });
  }],
  ['filter status dan refresh', async page => {
    server(page);
    await loggedIn(page);
    await page.selectOption('#filter', 'Verified');
    assert.equal(await page.locator('#rows li').count(), 1);
    await page.selectOption('#filter', 'Rejected');
    assert.equal(await page.locator('#rows li[data-id="g3"]').count(), 1);
    await page.selectOption('#filter', 'all');
    await page.click('#refresh');
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Data dimuat'));
    assert.equal(bodies(page).filter(b => b.action === 'gift_list').length, 2);
  }],
  ['payload XSS di semua kolom tampil sebagai teks', async page => {
    const hostile = [{ ...baseItems()[0], name: XSS, guest: XSS, reference: XSS, reviewer: XSS, methodLabel: XSS, accountMasked: XSS }];
    server(page, hostile);
    await loggedIn(page);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.equal(await page.locator('#rows img, #rows script').count(), 0);
    const t = await page.locator('#rows li').innerText();
    assert.ok(t.includes('<img src=x onerror='));
    assert.ok(t.includes('<script>window.__xss=2</script>'));
  }],
  ['perubahan status: body, UI diperbarui, reviewer dikirim', async page => {
    server(page);
    await loggedIn(page);
    await page.fill('#reviewer', 'Rina');
    await page.locator('#rows li[data-id="g1"] [data-action="Verified"]').click();
    await page.waitForFunction(() => document.querySelector('#rows li[data-id="g1"] [data-status]').textContent === 'Verified');
    const b = bodies(page).find(x => x.action === 'gift_status');
    assert.deepEqual(b, { action: 'gift_status', id: 'g1', status: 'Verified', token: GOOD, reviewer: 'Rina' });
    assert.ok((await rowText(page, 'g1')).includes('Rina'));
    assert.match(await page.locator('#counts').innerText(), /Pending: 0 \| Verified: 2/);
    // kembali ke Pending
    await page.locator('#rows li[data-id="g1"] [data-action="Pending"]').click();
    await page.waitForFunction(() => document.querySelector('#rows li[data-id="g1"] [data-status]').textContent === 'Pending');
    assert.equal(bodies(page).filter(x => x.action === 'gift_status').length, 2);
  }],
  ['tombol dinonaktifkan selama permintaan berjalan', async page => {
    server(page);
    await loggedIn(page);
    let release;
    const gate = new Promise(r => { release = r; });
    const orig = page.state.onPost;
    page.state.onPost = async info => { if (JSON.parse(info.body).action === 'gift_status') await gate; return orig(info); };
    await page.locator('#rows li[data-id="g1"] [data-action="Rejected"]').click();
    await page.waitForFunction(() => [...document.querySelectorAll('#rows button')].every(b => b.disabled));
    release();
    await page.waitForFunction(() => document.querySelector('#rows li[data-id="g1"] [data-status]').textContent === 'Rejected');
  }],
  ['transisi tidak valid: error server ditampilkan, status tidak berubah', async page => {
    server(page, baseItems(), { statusError: 'Status sudah sama.' });
    await loggedIn(page);
    await page.locator('#rows li[data-id="g1"] [data-action="Verified"]').click();
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Status sudah sama.');
    assert.equal(await page.locator('#rows li[data-id="g1"] [data-status]').innerText(), 'Pending');
  }],
  ['batal pada dialog konfirmasi tidak mengirim request', async page => {
    server(page);
    page.removeAllListeners('dialog');
    let seen = 0;
    page.on('dialog', d => { seen++; d.dismiss(); });
    await loggedIn(page);
    await page.locator('#rows li[data-id="g1"] [data-action="Verified"]').click();
    await page.waitForTimeout(300);
    assert.equal(seen, 1);
    assert.equal(bodies(page).filter(b => b.action === 'gift_status').length, 0);
    assert.equal(await page.locator('#rows li[data-id="g1"] [data-status]').innerText(), 'Pending');
  }],
  ['bukti: diambil saat klik, blob: img, tanpa tautan, URL dicabut saat ditutup', async page => {
    server(page);
    await page.addInitScript(() => {
      window.__revoked = [];
      const orig = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = u => { window.__revoked.push(u); orig(u); };
    });
    await loggedIn(page);
    assert.equal(bodies(page).filter(b => b.action === 'gift_proof').length, 0);
    await page.locator('#rows li[data-id="g1"] [data-proof]').click();
    await page.locator('#proof-modal').waitFor({ state: 'visible' });
    const b = bodies(page).find(x => x.action === 'gift_proof');
    assert.deepEqual(b, { action: 'gift_proof', id: 'g1', token: GOOD });
    const src = await page.locator('#proof-img').getAttribute('src');
    assert.ok(src.startsWith('blob:'), src);
    assert.equal(await page.locator('a[href^="http"], a[download]').count(), 0);
    await page.click('#proof-close');
    assert.equal(await page.locator('#proof-modal').isHidden(), true);
    assert.equal(await page.locator('#proof-img').getAttribute('src'), null);
    assert.ok((await page.evaluate(() => window.__revoked)).includes(src));
  }],
  ['bukti: dicabut otomatis setelah 60 detik', async page => {
    server(page);
    await page.addInitScript(() => {
      window.__revoked = [];
      const orig = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = u => { window.__revoked.push(u); orig(u); };
      const st = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...a) => st(fn, ms === 60000 ? 200 : ms, ...a);
    });
    await loggedIn(page);
    await page.locator('#rows li[data-id="g1"] [data-proof]').click();
    await page.locator('#proof-modal').waitFor({ state: 'visible' });
    await page.locator('#proof-modal').waitFor({ state: 'hidden' });
    assert.equal((await page.evaluate(() => window.__revoked)).length, 1);
  }],
  ['bukti tidak tersedia: pesan error dan tanpa modal', async page => {
    server(page);
    await loggedIn(page);
    const orig = page.state.onPost;
    page.state.onPost = info => JSON.parse(info.body).action === 'gift_proof' ? { status: 200, json: { ok: false, error: 'Bukti tidak tersedia.' } } : orig(info);
    await page.locator('#rows li[data-id="g1"] [data-proof]').click();
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Bukti tidak tersedia.');
    assert.equal(await page.locator('#proof-modal').isHidden(), true);
  }],
  ['sessionStorage hanya jika dicentang; keluar menghapus token', async page => {
    server(page);
    await open(page);
    await login(page);
    await page.locator('#rows li').first().waitFor();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('gift_admin_token')), null);
    await page.click('#logout');
    assert.equal(await page.locator('#login-panel').isVisible(), true);
    assert.equal(await page.locator('#rows li').count(), 0);
    await login(page, GOOD, true);
    await page.locator('#rows li').first().waitFor();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('gift_admin_token')), GOOD);
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    await page.click('#logout');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('gift_admin_token')), null);
    // setelah keluar tidak ada request lagi dan input token kosong
    const n = page.state.posts.length;
    await page.waitForTimeout(200);
    assert.equal(page.state.posts.length, n);
    assert.equal(await page.inputValue('#token'), '');
  }],
  ['lencana "Kemungkinan duplikat" hanya pada item possibleDuplicate:true', async (page, vp) => {
    const items = baseItems();
    items[0].possibleDuplicate = true;
    items[1].possibleDuplicate = false;
    server(page, items);
    await loggedIn(page);
    assert.equal(await page.locator('#rows [data-dup]').count(), 1);
    assert.equal(await page.locator('#rows li[data-id="g1"] [data-dup]').textContent(), 'Kemungkinan duplikat');
    assert.equal(await page.locator('#rows li[data-id="g2"] [data-dup]').count(), 0);
    assert.equal(await hasHorizontalOverflow(page), false);
    const box = await page.locator('#rows li[data-id="g1"] [data-dup]').boundingBox();
    assert.ok(box && box.x + box.width <= vp.width + 1);
  }],
  ['tata letak: tanpa overflow horizontal, daftar terlihat', async (page, vp) => {
    server(page);
    await loggedIn(page);
    assert.equal(await hasHorizontalOverflow(page), false);
    const box = await page.locator('#rows').boundingBox();
    assert.ok(box && box.width > 0 && box.x + box.width <= vp.width + 1);
    for (const sel of ['#refresh', '#logout', '#rows li:first-child button']) {
      assert.ok((await page.locator(sel).first().boundingBox()).height >= 44, sel);
    }
    // nama panjang tidak membuat overflow
    const long = [{ ...baseItems()[0], name: 'A'.repeat(80), reference: 'B'.repeat(60) }];
    server(page, long);
    await page.click('#refresh');
    await page.waitForFunction(() => document.querySelector('#rows li strong').textContent.length === 80);
    assert.equal(await hasHorizontalOverflow(page), false);
  }]
];

const browser = await launch();
for (const vp of VIEWPORTS) {
  for (const [name, fn] of tests) {
    if (vp.name !== '390x844' && !name.startsWith('tata letak') && !name.startsWith('daftar terotorisasi') && !name.startsWith('lencana')) continue;
    await test(vp, name, fn, browser);
  }
}
await browser.close();
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
