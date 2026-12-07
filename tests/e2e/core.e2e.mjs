// Core E2E untuk Web.html. Jalankan: node tests/e2e/core.e2e.mjs (butuh server statis di BASE_URL).
// Semua jaringan Apps Script di-mock; tidak ada request ke endpoint live.
import assert from 'node:assert/strict';
import {
  BASE_URL, VIEWPORTS, SCREENSHOT_DIR, launch, newPage, gotoInvitation, openInvitation,
  hasHorizontalOverflow, closeAll, makeWishes, pagedHandler
} from './helpers.mjs';

const results = [];
async function test(vp, name, fn, browser) {
  const label = `[${vp.name}] ${name}`;
  let page;
  try {
    page = await newPage(browser, vp, fn.opts || {});
    await fn(page, vp, browser);
    assert.deepEqual(page.state.errors, [], 'console/page errors');
    results.push({ label, ok: true });
    console.log('PASS ' + label);
  } catch (err) {
    results.push({ label, ok: false });
    console.log('FAIL ' + label + '\n     ' + String(err.message).split('\n').join('\n     '));
  } finally {
    if (page) await closeAll(page).catch(() => {});
  }
}
const withOpts = (opts, fn) => { fn.opts = opts; return fn; };

async function fillRsvp(page, { name = 'Budi Santoso', message = 'Selamat menempuh hidup baru', attendance = 'hadir' } = {}) {
  await page.fill('#rsvp-name', name);
  await page.selectOption('#rsvp-status', attendance);
  await page.fill('#rsvp-message', message);
}
const statusText = page => page.locator('#rsvp-status-msg').innerText();
const waitWishes = (page, n) => page.waitForFunction(c => document.querySelectorAll('#wishes-list > div').length === c, n);

async function reachServer() {
  try { await fetch(BASE_URL + '/Web.html'); } catch { console.error('Server tidak terjangkau di ' + BASE_URL); process.exit(2); }
}

const tests = [
  ['unpkg diblokir: tidak ada error, fitur inti jalan', async (page) => {
    await gotoInvitation(page, '?to=Bapak%20Budi');
    await waitWishes(page, 3);
    assert.deepEqual(page.state.blocked.filter(h => h === 'unpkg.com'), [], 'halaman tidak lagi meminta unpkg');
    assert.equal(await page.locator('#guest-name').innerText(), 'Bapak Budi');
    assert.equal(await page.locator('#gallery-grid figure').count(), 7);
    assert.ok(await page.locator('#cover-gate svg use').count() >= 1, 'ikon sprite ada');
  }],

  ['?to= personalisasi dan payload hostile', async (page) => {
    await gotoInvitation(page, '?to=' + encodeURIComponent('<img src=x onerror="window.__pwn=1">'));
    assert.equal(await page.locator('#guest-name').innerText(), '<img src=x onerror="window.__pwn=1">');
    assert.equal(await page.locator('#guest-name img').count(), 0);
    assert.equal(await page.evaluate(() => window.__pwn), undefined);
    assert.ok((await page.inputValue('#rsvp-name')).startsWith('<img'));
  }],

  ['cover: tab tidak masuk main, buka undangan membuka scroll dan fokus hero', async (page, vp) => {
    await gotoInvitation(page);
    const lock = await page.evaluate(() => getComputedStyle(document.body).overflow);
    assert.equal(lock, 'hidden');
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      const inMain = await page.evaluate(() => !!document.activeElement.closest('main, #music-wrap'));
      assert.equal(inMain, false, 'fokus masuk main sebelum dibuka (tab ke-' + (i + 1) + ')');
    }
    await page.screenshot({ path: `${SCREENSHOT_DIR}/final-feat001-${vp.name}-cover.png` });
    assert.equal(await hasHorizontalOverflow(page), false, 'overflow horizontal di cover');
    await openInvitation(page);
    assert.equal(await page.evaluate(() => document.getElementById('cover-gate').getAttribute('aria-hidden')), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'hero-heading');
    assert.equal(await page.evaluate(() => document.getElementById('main').inert), false);
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflow), 'hidden');
    await page.mouse.move(vp.width / 2, vp.height / 2);
    await page.mouse.wheel(0, 900);
    await page.waitForFunction(() => window.scrollY > 100);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/final-feat001-${vp.name}-open.png` });
  }],

  ['cover 375x667 dapat dijangkau penuh', async (page) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await gotoInvitation(page, '?to=' + encodeURIComponent('Bapak/Ibu Nama Tamu Yang Cukup Panjang Sekali'));
    const btn = page.locator('#cover-gate button');
    await btn.scrollIntoViewIfNeeded();
    const box = await btn.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 667, 'tombol di dalam viewport: ' + JSON.stringify(box));
    await page.locator('#cover-gate p').first().scrollIntoViewIfNeeded();
    const top = await page.locator('#cover-gate p').first().boundingBox();
    assert.ok(top.y >= 0, 'judul cover terjangkau: ' + JSON.stringify(top));
    assert.equal(await hasHorizontalOverflow(page), false);
  }],

  ['countdown berdetak', async (page) => {
    await gotoInvitation(page);
    const read = () => page.locator('#seconds').innerText();
    const a = await read();
    await page.waitForTimeout(2200);
    const b = await read();
    assert.notEqual(a, b, 'detik berubah');
    assert.match(await page.locator('#days').innerText(), /^\d{2,}$/);
  }],

  ['tombol salin: dengan clipboard', withOpts({ permissions: ['clipboard-read', 'clipboard-write'] }, async (page) => {
    await gotoInvitation(page);
    await openInvitation(page);
    const btn = page.locator('button', { hasText: 'Salin Rekening' }).first();
    await btn.click();
    await page.waitForFunction(() => [...document.querySelectorAll('button span')].some(s => s.textContent === 'Tersalin!'));
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '708201003800503');
  })],

  ['tombol salin: tanpa navigator.clipboard (fallback execCommand)', async (page) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
    await gotoInvitation(page);
    await openInvitation(page);
    assert.equal(await page.evaluate(() => navigator.clipboard), undefined);
    await page.locator('button', { hasText: 'Salin Rekening' }).nth(1).click();
    await page.waitForFunction(() => [...document.querySelectorAll('button span')].some(s => s.textContent === 'Tersalin!'));
    assert.equal(await page.locator('textarea[readonly]').count(), 0, 'textarea sementara dibersihkan');
  }],

  ['RSVP: validasi nama (spasi) memblokir kirim dan fokus ke nama', async (page) => {
    await gotoInvitation(page);
    await openInvitation(page);
    await fillRsvp(page, { name: ' a ' });
    await page.click('#rsvp-submit');
    assert.match(await statusText(page), /Nama minimal 2 huruf/);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'rsvp-name');
    assert.equal(page.state.posts.length, 0);
  }],

  ['RSVP: sukses, bentuk body persis, cooldown 30 detik, pesan terhapus', async (page, vp) => {
    await gotoInvitation(page);
    await openInvitation(page);
    await waitWishes(page, 3);
    await fillRsvp(page, { name: '  Budi Santoso ', message: ' Tuhan memberkati ' });
    const getsBefore = page.state.gets.length;
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Terima kasih/.test(document.getElementById('rsvp-status-msg').textContent));
    assert.equal(page.state.posts.length, 1);
    const post = page.state.posts[0];
    assert.match(post.headers['content-type'], /text\/plain/);
    const body = JSON.parse(post.body);
    assert.deepEqual(Object.keys(body).sort(), ['attendance', 'guests', 'message', 'name', 'website']);
    assert.deepEqual(body, { name: 'Budi Santoso', attendance: 'hadir', guests: 1, message: 'Tuhan memberkati', website: '' });
    assert.equal(await page.inputValue('#rsvp-message'), '');
    assert.ok(page.state.gets.length > getsBefore, 'ucapan dimuat ulang setelah sukses');
    await page.screenshot({ path: `${SCREENSHOT_DIR}/final-feat001-${vp.name}-rsvp.png` });
    // cooldown
    await page.fill('#rsvp-message', 'Kirim lagi');
    await page.click('#rsvp-submit');
    assert.match(await statusText(page), /tunggu/);
    assert.equal(page.state.posts.length, 1, 'tidak ada POST kedua saat cooldown');
  }],

  ['RSVP: tidak hadir mengirim guests 0', async (page) => {
    await gotoInvitation(page);
    await openInvitation(page);
    await fillRsvp(page, { attendance: 'tidak_hadir' });
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Terima kasih/.test(document.getElementById('rsvp-status-msg').textContent));
    const body = JSON.parse(page.state.posts[0].body);
    assert.equal(body.attendance, 'tidak_hadir');
    assert.equal(body.guests, 0);
  }],

  ['RSVP: 500 HTML, 200 non-JSON, ok:false; tombol aktif, teks dipertahankan', async (page) => {
    await gotoInvitation(page);
    await openInvitation(page);
    await fillRsvp(page, { message: 'Doa saya tetap ada' });

    page.state.onPost = () => ({ status: 500, contentType: 'text/html', body: '<html>Error</html>' });
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /kode 500/.test(document.getElementById('rsvp-status-msg').textContent));
    assert.equal(await page.locator('#rsvp-submit').isDisabled(), false);
    assert.equal(await page.inputValue('#rsvp-message'), 'Doa saya tetap ada');

    page.state.onPost = () => ({ status: 200, contentType: 'text/html', body: '<html>Login</html>' });
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /tidak dikenali/.test(document.getElementById('rsvp-status-msg').textContent));
    assert.equal(await page.locator('#rsvp-submit').isDisabled(), false);

    page.state.onPost = () => ({ status: 200, json: { ok: false, error: 'Nama sudah terdaftar.' } });
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Nama sudah terdaftar\./.test(document.getElementById('rsvp-status-msg').textContent));
    assert.equal(await page.inputValue('#rsvp-message'), 'Doa saya tetap ada');
    assert.equal((await page.locator('#rsvp-submit').textContent()).trim(), 'Kirim Konfirmasi');
    assert.equal(await page.evaluate(() => localStorage.getItem('rsvp_last_sent')), null, 'kegagalan tidak memicu cooldown');
  }],

  ['RSVP: timeout 15 detik', async (page) => {
    await gotoInvitation(page);
    await openInvitation(page);
    await fillRsvp(page);
    page.state.onPost = () => 'hang';
    await page.click('#rsvp-submit');
    assert.equal(await page.locator('#rsvp-submit').textContent(), 'Mengirim...');
    await page.waitForFunction(() => /terlalu lama/.test(document.getElementById('rsvp-status-msg').textContent), null, { timeout: 20000 });
    assert.equal(await page.locator('#rsvp-submit').isDisabled(), false);
    assert.equal(await page.inputValue('#rsvp-message'), 'Selamat menempuh hidup baru');
  }],

  ['ucapan: 3 halaman, tanpa scroll bersarang', async (page) => {
    page.state.onGet = pagedHandler(makeWishes(25));
    await gotoInvitation(page);
    await waitWishes(page, 10);
    await openInvitation(page);
    const more = page.locator('#wishes-more');
    await more.scrollIntoViewIfNeeded();
    await more.click();
    await waitWishes(page, 20);
    await more.click();
    await waitWishes(page, 25);
    assert.equal(await more.isHidden(), true);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('wishes-list')).overflowY), 'visible');
    const befores = page.state.gets.map(g => g.url.searchParams.get('before'));
    assert.deepEqual(befores, [null, '16', '6']);
    assert.match(await page.locator('#wishes-list').innerText(), /Hadir/i);
  }],

  ['ucapan: kosong', async (page) => {
    page.state.onGet = () => ({ status: 200, json: { items: [], hasMore: false, nextBefore: null } });
    await gotoInvitation(page);
    await page.waitForFunction(() => /Belum ada ucapan/.test(document.getElementById('wishes-note').textContent));
    assert.equal(await page.locator('#wishes-more').isHidden(), true);
  }],

  ['ucapan: error tanpa data palsu, tombol Coba lagi memulihkan', async (page) => {
    page.state.onGet = () => ({ status: 500, contentType: 'text/html', body: 'oops' });
    await gotoInvitation(page);
    const retry = page.locator('#wishes-retry');
    await retry.waitFor();
    await openInvitation(page);
    const text = await page.locator('#wishes-list').innerText();
    assert.doesNotMatch(text, /Budi Santoso|Siti Aminah/);
    assert.match(text, /belum dapat dimuat/);
    page.state.onGet = pagedHandler(makeWishes(3));
    await retry.click();
    await waitWishes(page, 3);
  }],

  ['ucapan: payload hostile tampil sebagai teks, label/tanggal toleran', async (page) => {
    page.state.onGet = () => ({ status: 200, json: { items: [
      { id: 3, name: '<img src=x onerror="window.__pwn=1">', attendance: 'aneh', message: '<script>window.__pwn=2</script>', createdAt: 'bukan-tanggal' },
      { id: 2, name: 'Rina', attendance: 'tidak_hadir', message: 'Maaf ya', createdAt: '2027-01-15T10:00:00Z' },
      { id: 1, name: 'Dewi', attendance: 'hadir', message: 'Hadir!' }
    ], hasMore: false, nextBefore: null } });
    await gotoInvitation(page);
    await waitWishes(page, 3);
    assert.equal(await page.locator('#wishes-list img, #wishes-list script').count(), 0);
    assert.equal(await page.evaluate(() => window.__pwn), undefined);
    const cards = page.locator('#wishes-list > div');
    const first = await cards.nth(0).innerText();
    assert.match(first, /<img src=x/);
    assert.match(first, /TAMU/i);
    assert.doesNotMatch(first, /20\d\d/, 'tanggal tidak valid tidak ditampilkan');
    assert.match(await cards.nth(1).innerText(), /2027/);
    assert.doesNotMatch(await cards.nth(2).innerText(), /20\d\d/);
  }],

  ['reduced-motion: konten langsung terlihat', withOpts({ reducedMotion: 'reduce' }, async (page) => {
    await gotoInvitation(page);
    await openInvitation(page);
    const op = await page.evaluate(() => [...document.querySelectorAll('.fade-up')].map(e => getComputedStyle(e).opacity));
    assert.ok(op.length > 5 && op.every(o => o === '1'), 'semua .fade-up opacity 1');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('cover-gate')).transform), 'none');
  })],

  ['tanpa JS: konten terlihat dan bisa discroll', withOpts({ javaScriptEnabled: false }, async (page) => {
    await gotoInvitation(page);
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflow), 'hidden');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('cover-gate')).display), 'none');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.fade-up')).opacity), '1');
    assert.equal(await page.getByText('Martumpol').first().isVisible(), true);
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(400);
    assert.ok(await page.evaluate(() => window.scrollY) > 200, 'halaman bisa discroll tanpa JS');
  })],

  ['tanpa overflow horizontal setelah dibuka dan di-scroll', async (page, vp) => {
    await gotoInvitation(page);
    await openInvitation(page);
    for (let y = 0; y < 12; y++) {
      await page.mouse.wheel(0, 1000);
      await page.waitForTimeout(60);
      assert.equal(await hasHorizontalOverflow(page), false, 'overflow pada langkah scroll ' + y);
    }
    await page.screenshot({ path: `${SCREENSHOT_DIR}/final-feat001-${vp.name}-bottom.png` });
  }],
];

await reachServer();
const browser = await launch();
for (const vp of VIEWPORTS) {
  for (const [name, fn] of tests) {
    if (name.startsWith('cover 375x667') && vp.name !== '390x844') continue;
    await test(vp, name, fn, browser);
  }
}
await browser.close();

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
