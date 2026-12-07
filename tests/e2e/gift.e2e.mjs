// Gift confirmation E2E (FEAT-002): formulir konfirmasi hadiah tamu.
// Jalankan: node tests/e2e/gift.e2e.mjs (butuh server statis di BASE_URL). Semua Apps Script di-mock; tidak ada trafik ke endpoint live.
import assert from 'node:assert/strict';
import { VIEWPORTS, launch, newPage, gotoInvitation, closeAll, makeWishes, openInvitation, hasHorizontalOverflow } from './helpers.mjs';

const results = [];
const FEATURES_GET = () => ({ status: 200, json: { items: makeWishes(2), hasMore: false, nextBefore: null, meta: { features: ['gift'] } } });
const LEGACY_GET = () => ({ status: 200, json: { items: makeWishes(2), hasMore: false, nextBefore: null } });

async function test(vp, name, fn, browser, opts = {}) {
  const label = `[${vp.name}] ${name}`;
  let page;
  try {
    page = await newPage(browser, vp);
    page.state.onGet = opts.legacy ? LEGACY_GET : FEATURES_GET;
    await fn(page, vp);
    assert.deepEqual(page.state.errors, [], 'console/page errors');
    // tidak pernah ada permintaan ke URL selain host script yang di-mock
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

const giftPosts = page => page.state.posts.map(p => JSON.parse(p.body)).filter(b => b.action === 'gift_submit');
async function setup(page, query = '') {
  await gotoInvitation(page, query);
  await openInvitation(page);
  await page.locator('#gift-form').waitFor({ state: 'visible' });
}
async function fill(page, { name, amount, ref } = {}) {
  const set = (sel, v) => page.evaluate(([s, val]) => { const el = document.querySelector(s); el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, [sel, v]);
  if (name !== undefined) await set('#gift-name', name);
  if (amount !== undefined) await set('#gift-amount', amount);
  if (ref !== undefined) await set('#gift-ref', ref);
}
const msg = page => page.locator('#gift-status-msg');
async function submit(page) { await page.click('#gift-submit'); }
async function resetCooldown(page) { await page.evaluate(() => localStorage.removeItem('gift_last_sent')); }

// PNG gradien 2000x1500 dibuat di browser (kecil sebagai PNG, tetapi perlu diperkecil)
async function makePng(page, w, h) {
  const b64 = await page.evaluate(async ([w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#c9a24b'); g.addColorStop(1, '#2b3a55');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = '#fff'; x.fillRect(w / 4, h / 4, w / 2, h / 2);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return btoa(s);
  }, [w, h]);
  return Buffer.from(b64, 'base64');
}

const ACCOUNTS = async page => ({
  bri: await page.locator('#rek-bri').textContent(),
  bca: await page.locator('#rek-bca').textContent()
});

const tests = [
  ['GET lama tanpa meta: formulir tersembunyi, pesan belum tersedia, rekening tidak berubah', async page => {
    await gotoInvitation(page);
    await openInvitation(page);
    await page.waitForFunction(() => document.querySelectorAll('#wishes-list > *').length > 0);
    assert.equal(await page.locator('#gift-confirm-section').isVisible(), false);
    assert.equal(await page.locator('#gift-form').isVisible(), false);
    const note = page.locator('#gift-unavailable');
    assert.equal(await note.isVisible(), true);
    assert.ok((await note.textContent()).includes('Konfirmasi hadiah belum tersedia saat ini. Transfer tetap dapat dilakukan ke rekening di atas.'));
    assert.equal(page.state.posts.length, 0);
    const a = await ACCOUNTS(page);
    assert.equal(a.bri.trim(), '708201003800503');
    assert.equal(a.bca.trim(), '5865612009');
    const html = await page.content();
    assert.ok(html.includes('a.n. Amos Gomgom Christinus Panjaitan') && html.includes('a.n. Sri Dewi Nandita Sari Siregar'));
    assert.equal(await page.locator('button[onclick^="copyText"]').count(), 2);
  }, { legacy: true }],
  ['GET gagal (HTTP 500): tetap tidak tersedia, tanpa error halaman', async page => {
    page.state.onGet = () => ({ status: 500, body: 'gagal', contentType: 'text/plain' });
    await gotoInvitation(page);
    await openInvitation(page);
    await page.waitForSelector('#wishes-retry');
    assert.equal(await page.locator('#gift-form').isVisible(), false);
    assert.equal(await page.locator('#gift-unavailable').isVisible(), true);
  }],
  ['meta.features berisi gift: formulir terlihat, catatan tidak tersedia disembunyikan', async page => {
    await setup(page);
    assert.equal(await page.locator('#gift-unavailable').isVisible(), false);
    assert.equal(await page.locator('#gift-confirm-section').isVisible(), true);
    const opts = await page.$$eval('#gift-method option', o => o.map(x => [x.value, x.textContent]));
    assert.deepEqual(opts, [['bri', 'Bank BRI'], ['bca', 'Bank BCA']]);
    const text = await page.locator('#gift-confirm-section').textContent();
    assert.ok(text.includes('Jangan pernah membagikan PIN, kata sandi, atau kode OTP Anda. Formulir ini tidak memintanya.'));
    assert.ok(/opsional/i.test(text) && /ditinjau/.test(text));
    assert.equal(page.state.gets.length, 1, 'hanya satu GET (tanpa permintaan tambahan)');
  }],
  ['tidak ada input password/PIN/OTP; honeypot ada dan tersembunyi', async page => {
    await setup(page);
    assert.equal(await page.locator('#gift-form input[type="password"]').count(), 0);
    const names = await page.$$eval('#gift-form input, #gift-form select, #gift-form textarea', els => els.map(e => (e.name + ' ' + e.id + ' ' + (e.autocomplete || '')).toLowerCase()));
    for (const n of names) assert.ok(!/\b(pin|otp|password|passwd)\b/.test(n), n);
    const hp = page.locator('#gift-website');
    assert.equal(await hp.count(), 1);
    assert.equal(await hp.isVisible(), false);
    assert.equal(await hp.getAttribute('name'), 'website');
    assert.equal(await hp.getAttribute('tabindex'), '-1');
    assert.equal(await hp.getAttribute('aria-hidden'), 'true');
  }],
  ['CSP meta memuat blob: di img-src tanpa melebarkan script/connect', async page => {
    await gotoInvitation(page);
    const csp = await page.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content');
    const img = csp.split(';').map(s => s.trim()).find(s => s.startsWith('img-src'));
    assert.ok(img.split(/\s+/).includes('blob:'));
    const script = csp.split(';').map(s => s.trim()).find(s => s.startsWith('script-src'));
    assert.ok(!script.includes('blob:'));
    const connect = csp.split(';').map(s => s.trim()).find(s => s.startsWith('connect-src'));
    assert.equal(connect, 'connect-src https://script.google.com https://script.googleusercontent.com');
  }],
  ['prefill dari ?to= dan POST membawa guest dengan body gift_submit', async page => {
    await setup(page, '?to=Budi+Santoso');
    assert.equal(await page.inputValue('#gift-name'), 'Budi Santoso');
    await page.selectOption('#gift-method', 'bca');
    await fill(page, { name: 'Budi S', amount: '250000', ref: 'TRX-001/ab.c_d' });
    await submit(page);
    await msg(page).waitFor({ state: 'visible' });
    const posts = giftPosts(page);
    assert.equal(posts.length, 1);
    const b = posts[0];
    assert.deepEqual(Object.keys(b).sort(), ['action', 'amount', 'guest', 'id', 'method', 'name', 'reference', 'website']);
    assert.equal(b.action, 'gift_submit');
    assert.equal(b.name, 'Budi S');
    assert.equal(b.guest, 'Budi Santoso');
    assert.equal(b.method, 'bca');
    assert.equal(b.amount, '250000');
    assert.equal(b.reference, 'TRX-001/ab.c_d');
    assert.equal(b.website, '');
    assert.ok(/^[A-Za-z0-9_-]{8,64}$/.test(b.id));
    assert.match(page.state.posts[0].headers['content-type'], /text\/plain/);
  }],
  ['validasi nama: kosong dan terlalu pendek tidak dikirim', async page => {
    await setup(page);
    await fill(page, { name: '' });
    await submit(page);
    assert.match(await msg(page).textContent(), /Nama pengirim/);
    await fill(page, { name: 'A' });
    await submit(page);
    assert.match(await msg(page).textContent(), /2 sampai 80/);
    assert.equal(page.state.posts.length, 0);
  }],
  ['validasi nominal: abc, 1.5, -5, nol, terlalu besar ditolak; kosong diterima', async page => {
    await setup(page);
    for (const bad of ['abc', '1.5', '-5', '0', '1000000000000', '1,5']) {
      await fill(page, { name: 'Budi', amount: bad });
      await submit(page);
      assert.match(await msg(page).textContent(), /Nominal/, bad);
    }
    assert.equal(page.state.posts.length, 0);
    await fill(page, { name: 'Budi', amount: '' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(giftPosts(page)[0].amount, '');
  }],
  ['helper nominal menampilkan Rupiah', async page => {
    await setup(page);
    await page.fill('#gift-amount', '1500000');
    assert.equal((await page.locator('#gift-amount-help').textContent()).replace(/\u00a0/g, ' '), 'Rp 1.500.000');
    assert.equal(await page.getAttribute('#gift-amount', 'inputmode'), 'numeric');
    assert.equal(await page.getAttribute('#gift-ref', 'maxlength'), '60');
  }],
  ['validasi referensi: karakter tidak valid ditolak', async page => {
    await setup(page);
    for (const bad of ['<b>x</b>', 'abc;def', 'a'.repeat(61), "x'y"]) {
      await fill(page, { name: 'Budi', ref: bad });
      await submit(page);
      assert.match(await msg(page).textContent(), /Referensi/, bad);
    }
    assert.equal(page.state.posts.length, 0);
  }],
  ['bukti: tipe salah (teks bernama .jpg) dan terlalu besar ditolak', async page => {
    await setup(page);
    await page.setInputFiles('#gift-proof', { name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('ini bukan gambar') });
    await page.waitForFunction(() => /Format gambar/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(await page.locator('#gift-proof-wrap').isVisible(), false);
    assert.equal(await page.inputValue('#gift-proof').catch(() => ''), '');
    await page.setInputFiles('#gift-proof', { name: 'x.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
    await page.waitForFunction(() => /Format gambar/.test(document.getElementById('gift-status-msg').textContent));
    const big = Buffer.alloc(8 * 1024 * 1024 + 10);
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(big);
    await page.setInputFiles('#gift-proof', { name: 'big.png', mimeType: 'image/png', buffer: big });
    await page.waitForFunction(() => /terlalu besar/.test(document.getElementById('gift-status-msg').textContent));
    await fill(page, { name: 'Budi' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(giftPosts(page)[0].proof, undefined, 'bukti yang ditolak tidak ikut terkirim');
  }],
  ['bukti PNG besar diperkecil menjadi JPEG <= 300000 byte, pratinjau tampil, bisa dihapus, terkirim', async page => {
    await setup(page);
    const png = await makePng(page, 2400, 1800);
    await page.setInputFiles('#gift-proof', { name: 'bukti.png', mimeType: 'image/png', buffer: png });
    await page.locator('#gift-proof-wrap').waitFor({ state: 'visible' });
    const src = await page.getAttribute('#gift-proof-preview', 'src');
    assert.ok(src.startsWith('blob:'));
    await page.waitForFunction(() => { const i = document.getElementById('gift-proof-preview'); return i.complete && i.naturalWidth > 0; });
    const dims = await page.evaluate(() => { const i = document.getElementById('gift-proof-preview'); return [i.naturalWidth, i.naturalHeight]; });
    assert.ok(Math.max(...dims) <= 1280, 'dimensi ' + dims);
    assert.equal(Math.max(...dims), 1280);
    await fill(page, { name: 'Budi' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    const b = giftPosts(page)[0];
    assert.equal(b.proof.mime, 'image/jpeg');
    const bytes = Buffer.from(b.proof.data, 'base64');
    assert.ok(bytes.length <= 300000, 'ukuran ' + bytes.length);
    assert.equal(bytes[0], 0xFF); assert.equal(bytes[1], 0xD8); assert.equal(bytes[2], 0xFF);
    assert.deepEqual(Object.keys(b.proof).sort(), ['data', 'mime']);
    // setelah sukses, bukti dibersihkan
    assert.equal(await page.locator('#gift-proof-wrap').isVisible(), false);
  }],
  ['tombol hapus gambar membersihkan bukti', async page => {
    await setup(page);
    await page.setInputFiles('#gift-proof', { name: 'b.png', mimeType: 'image/png', buffer: await makePng(page, 600, 400) });
    await page.locator('#gift-proof-wrap').waitFor({ state: 'visible' });
    await page.click('#gift-proof-remove');
    assert.equal(await page.locator('#gift-proof-wrap').isVisible(), false);
    assert.equal(await page.getAttribute('#gift-proof-preview', 'src'), null);
    await fill(page, { name: 'Budi' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(giftPosts(page)[0].proof, undefined);
  }],
  ['sukses: teks diterima/ditinjau, tidak pernah terverifikasi; formulir direset', async page => {
    await setup(page);
    await fill(page, { name: 'Budi', amount: '100000', ref: 'R1' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    const t = await msg(page).textContent();
    assert.equal(t, 'Terima kasih. Konfirmasi Anda telah kami terima dan akan ditinjau oleh mempelai.');
    assert.ok(!/verifikasi/i.test(t));
    assert.equal(await msg(page).getAttribute('role'), 'status');
    assert.equal(await page.inputValue('#gift-name'), '');
    assert.equal(await page.inputValue('#gift-amount'), '');
    assert.equal(await page.inputValue('#gift-ref'), '');
  }],
  ['duplicate:true: teks sukses ditambah catatan konfirmasi serupa', async page => {
    page.state.onPost = () => ({ status: 200, json: { ok: true, duplicate: true } });
    await setup(page);
    await fill(page, { name: 'Budi' });
    await submit(page);
    await page.waitForFunction(() => /serupa/.test(document.getElementById('gift-status-msg').textContent));
    const t = await msg(page).textContent();
    assert.ok(t.includes('Terima kasih. Konfirmasi Anda telah kami terima dan akan ditinjau oleh mempelai.'));
    assert.ok(t.includes('Konfirmasi serupa sudah tercatat.'));
    assert.ok(!/verifikasi/i.test(t));
  }],
  ['galat server {ok:false,error} tampil sebagai teks dan isian dipertahankan', async page => {
    page.state.onPost = () => ({ status: 200, json: { ok: false, error: 'Nominal tidak valid. <img src=x onerror="window.__y=1">' } });
    await setup(page);
    await fill(page, { name: 'Budi', amount: '5000' });
    await submit(page);
    await page.waitForFunction(() => /Nominal tidak valid/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(await msg(page).getAttribute('role'), 'alert');
    assert.equal(await page.locator('#gift-status-msg img').count(), 0);
    assert.equal(await page.evaluate(() => window.__y), undefined);
    assert.equal(await page.inputValue('#gift-name'), 'Budi');
    assert.equal(await page.inputValue('#gift-amount'), '5000');
  }],
  ['HTTP 500 dan respons non-JSON menampilkan galat dan mempertahankan isian', async page => {
    page.state.onPost = () => ({ status: 500, body: 'oops', contentType: 'text/plain' });
    await setup(page);
    await fill(page, { name: 'Budi' });
    await submit(page);
    await page.waitForFunction(() => /kode 500/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(await page.inputValue('#gift-name'), 'Budi');
    page.state.onPost = () => ({ status: 200, body: '<html>bukan json</html>', contentType: 'text/html' });
    await submit(page);
    await page.waitForFunction(() => /tidak dikenali/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(await page.inputValue('#gift-name'), 'Budi');
  }],
  ['timeout: pesan koneksi terlalu lama dan tombol aktif kembali', async page => {
    page.state.onPost = () => 'hang';
    await setup(page);
    await page.evaluate(() => { GIFT_TIMEOUT_MS = 600; });
    await fill(page, { name: 'Budi' });
    await submit(page);
    await page.waitForFunction(() => /terlalu lama/.test(document.getElementById('gift-status-msg').textContent), null, { timeout: 8000 });
    assert.equal(await page.locator('#gift-submit').isDisabled(), false);
    assert.equal(await page.inputValue('#gift-name'), 'Budi');
  }],
  ['keadaan loading: tombol nonaktif dan "Mengirim..." selama menunggu', async page => {
    let release;
    const gate = new Promise(r => { release = r; });
    page.state.onPost = async () => { await gate; return { status: 200, json: { ok: true } }; };
    await setup(page);
    await fill(page, { name: 'Budi' });
    await submit(page);
    await page.waitForFunction(() => document.getElementById('gift-submit').disabled);
    assert.equal((await page.locator('#gift-submit').textContent()).trim(), 'Mengirim...');
    release();
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(await page.locator('#gift-submit').isDisabled(), false);
    assert.equal((await page.locator('#gift-submit').textContent()).trim(), 'Kirim Konfirmasi');
    assert.equal(giftPosts(page).length, 1);
  }],
  ['cooldown 30 detik memblokir pengiriman kedua', async page => {
    await setup(page);
    await fill(page, { name: 'Budi' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    assert.ok(Number(await page.evaluate(() => localStorage.getItem('gift_last_sent'))) > 0);
    await fill(page, { name: 'Sari' });
    await submit(page);
    await page.waitForFunction(() => /tunggu/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(giftPosts(page).length, 1);
  }],
  ['idempotensi: id sama saat coba ulang tanpa perubahan, id baru setelah sukses atau perubahan', async page => {
    let n = 0;
    page.state.onPost = () => (++n === 1 ? { status: 500, body: 'x', contentType: 'text/plain' } : { status: 200, json: { ok: true } });
    await setup(page);
    await fill(page, { name: 'Budi', amount: '1000' });
    await submit(page);
    await page.waitForFunction(() => /kode 500/.test(document.getElementById('gift-status-msg').textContent));
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    const [a, b] = giftPosts(page);
    assert.equal(a.id, b.id);
    await resetCooldown(page);
    await fill(page, { name: 'Budi', amount: '1000' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent) && !document.getElementById('gift-submit').disabled);
    const posts = giftPosts(page);
    assert.equal(posts.length, 3);
    assert.notEqual(posts[2].id, a.id, 'id baru setelah sukses');
  }],
  ['XSS di nama dan ?to= dirender sebagai teks dan tidak dieksekusi', async page => {
    const xss = '<img src=x onerror="window.__x=1">';
    await setup(page, '?to=' + encodeURIComponent(xss));
    assert.equal(await page.inputValue('#gift-name'), xss);
    assert.equal(await page.locator('#gift-section img[src="x"]').count(), 0);
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(giftPosts(page)[0].name, xss);
    assert.equal(await page.evaluate(() => window.__x), undefined);
    assert.equal(await page.locator('#gift-status-msg img').count(), 0);
  }],
  ['honeypot terisi ikut terkirim sebagai website (server membuangnya)', async page => {
    await setup(page);
    await page.evaluate(() => { document.getElementById('gift-website').value = 'spam'; });
    await fill(page, { name: 'Bot' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    assert.equal(giftPosts(page)[0].website, 'spam');
  }],
  ['RSVP lama tetap mengirim persis {name,attendance,guests,message,website}', async page => {
    await setup(page);
    await page.fill('#rsvp-name', 'Tamu RSVP');
    await page.fill('#rsvp-message', 'Selamat');
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Terima kasih/.test(document.getElementById('rsvp-status-msg').textContent));
    const rsvp = page.state.posts.map(p => JSON.parse(p.body)).filter(b => !b.action);
    assert.equal(rsvp.length, 1);
    assert.deepEqual(Object.keys(rsvp[0]), ['name', 'attendance', 'guests', 'message', 'website']);
    assert.equal(giftPosts(page).length, 0);
  }],
  ['tidak ada log nama/nominal ke console saat kirim', async page => {
    const logs = [];
    page.on('console', m => logs.push(m.text()));
    await setup(page);
    await fill(page, { name: 'RahasiaNama', amount: '987654' });
    await submit(page);
    await page.waitForFunction(() => /kami terima/.test(document.getElementById('gift-status-msg').textContent));
    assert.ok(!logs.some(l => l.includes('RahasiaNama') || l.includes('987654')));
  }],
  ['tata letak: terlihat, tanpa overflow horizontal', async (page, vp) => {
    await setup(page);
    await page.locator('#gift-confirm-section').scrollIntoViewIfNeeded();
    assert.equal(await hasHorizontalOverflow(page), false);
    for (const sel of ['#gift-method', '#gift-name', '#gift-amount', '#gift-ref', '#gift-proof', '#gift-submit']) {
      const box = await page.locator(sel).boundingBox();
      assert.ok(box && box.width > 0 && box.x >= 0 && box.x + box.width <= vp.width + 1, sel + ' ' + JSON.stringify(box));
    }
    const h = (await page.locator('#gift-submit').boundingBox()).height;
    assert.ok(h >= 44, 'tombol min 44px: ' + h);
  }]
];

const browser = await launch();
for (const vp of VIEWPORTS) {
  for (const [name, fn, opts] of tests) {
    if (vp.name !== '390x844' && !name.startsWith('tata letak') && !name.startsWith('meta.features')) continue;
    await test(vp, name, fn, browser, opts || {});
  }
}
await browser.close();
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
