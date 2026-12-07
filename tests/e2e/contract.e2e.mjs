// Contract E2E: Web.html harus beradaptasi dengan kontrak lama (tanpa meta) dan baru (meta.features).
// Jalankan: node tests/e2e/contract.e2e.mjs (butuh server statis di BASE_URL). Semua Apps Script di-mock.
import assert from 'node:assert/strict';
import { BASE_URL, VIEWPORTS, launch, newPage, gotoInvitation, closeAll, makeWishes, openInvitation } from './helpers.mjs';

const results = [];
async function test(vp, name, fn, browser) {
  const label = `[${vp.name}] ${name}`;
  let page;
  try {
    page = await newPage(browser, vp);
    await fn(page, vp);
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
const waitWishes = (page, n) => page.waitForFunction(c => document.querySelectorAll('#wishes-list > div').length === c, n);
const statusText = page => page.locator('#rsvp-status-msg').innerText();
async function fill(page, attendance = 'hadir', name = 'Budi Santoso') {
  await page.fill('#rsvp-name', name);
  await page.selectOption('#rsvp-status', attendance);
  await page.fill('#rsvp-message', 'Selamat menempuh hidup baru');
}
const optionValues = page => page.$$eval('#rsvp-status option', os => os.map(o => o.value));
const legacyGet = () => ({ status: 200, json: { items: makeWishes(3), hasMore: false, nextBefore: null } });
const newGet = (extra = []) => () => ({
  status: 200,
  json: {
    items: [...extra, ...makeWishes(3)], hasMore: false, nextBefore: null,
    meta: { version: 2, features: ['upsert', 'ragu', 'moderation'] }
  }
});

const tests = [
  ['kontrak lama: tanpa opsi ragu, tanpa catatan, body POST persis lama', async (page) => {
    page.state.onGet = legacyGet;
    await gotoInvitation(page);
    await openInvitation(page);
    await waitWishes(page, 3);
    assert.deepEqual(await optionValues(page), ['hadir', 'tidak_hadir']);
    await fill(page);
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Terima kasih/.test(document.getElementById('rsvp-status-msg').textContent));
    assert.equal(page.state.posts.length, 1);
    const body = JSON.parse(page.state.posts[0].body);
    assert.deepEqual(Object.keys(body), ['name', 'attendance', 'guests', 'message', 'website']);
    assert.equal(body.attendance, 'hadir');
    assert.equal(body.guests, 1);
    assert.equal(await page.locator('#rsvp-upsert-note').isVisible(), false);
    assert.equal(await page.evaluate(() => localStorage.getItem('rsvp_sent_names')), null);
  }],
  ['kontrak lama: updated:true diabaikan, pesan terima kasih biasa', async (page) => {
    page.state.onGet = legacyGet;
    page.state.onPost = () => ({ status: 200, json: { ok: true, updated: true } });
    await gotoInvitation(page);
    await openInvitation(page);
    await waitWishes(page, 3);
    await fill(page);
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Terima kasih/.test(document.getElementById('rsvp-status-msg').textContent));
    assert.ok(!/diperbarui/.test(await statusText(page)));
  }],
  ['kontrak lama: tidak_hadir mengirim guests 0', async (page) => {
    page.state.onGet = legacyGet;
    await gotoInvitation(page);
    await openInvitation(page);
    await waitWishes(page, 3);
    await fill(page, 'tidak_hadir');
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Terima kasih/.test(document.getElementById('rsvp-status-msg').textContent));
    assert.equal(JSON.parse(page.state.posts[0].body).guests, 0);
  }],
  ['backend baru: opsi Masih Ragu muncul dan terkirim sebagai ragu', async (page) => {
    page.state.onGet = newGet([{ id: 99, name: 'Siti', attendance: 'ragu', message: 'Semoga bisa' }]);
    await gotoInvitation(page);
    await openInvitation(page);
    await waitWishes(page, 4);
    assert.deepEqual(await optionValues(page), ['hadir', 'tidak_hadir', 'ragu']);
    assert.ok((await page.locator('#wishes-list').textContent()).includes('Masih Ragu'));
    await fill(page, 'ragu');
    assert.equal(await page.locator('#rsvp-guests').isDisabled(), false);
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Terima kasih/.test(document.getElementById('rsvp-status-msg').textContent));
    const body = JSON.parse(page.state.posts[0].body);
    assert.deepEqual(Object.keys(body), ['name', 'attendance', 'guests', 'message', 'website']);
    assert.equal(body.attendance, 'ragu');
    assert.equal(body.guests, 1);
  }],
  ['backend baru: updated:true menampilkan pesan diperbarui dan catatan nama', async (page) => {
    page.state.onGet = newGet();
    page.state.onPost = () => ({ status: 200, json: { ok: true, updated: true } });
    await gotoInvitation(page);
    await openInvitation(page);
    await waitWishes(page, 3);
    await fill(page);
    assert.equal(await page.locator('#rsvp-upsert-note').isVisible(), false, 'belum pernah mengirim');
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /diperbarui/.test(document.getElementById('rsvp-status-msg').textContent));
    assert.equal(await statusText(page), 'Konfirmasi Anda diperbarui.');
    assert.equal(await page.locator('#rsvp-upsert-note').isVisible(), true);
    // muat ulang: nama diingat, catatan muncul saat nama yang sama diketik
    await page.reload({ waitUntil: 'load' });
    await openInvitation(page);
    await waitWishes(page, 3);
    await page.fill('#rsvp-name', '  budi   SANTOSO ');
    assert.equal(await page.locator('#rsvp-upsert-note').isVisible(), true);
    await page.fill('#rsvp-name', 'Orang Lain');
    assert.equal(await page.locator('#rsvp-upsert-note').isVisible(), false);
  }],
  ['backend baru: updated:false menampilkan terima kasih biasa', async (page) => {
    page.state.onGet = newGet();
    page.state.onPost = () => ({ status: 200, json: { ok: true, updated: false } });
    await gotoInvitation(page);
    await openInvitation(page);
    await waitWishes(page, 3);
    await fill(page);
    await page.click('#rsvp-submit');
    await page.waitForFunction(() => /Terima kasih/.test(document.getElementById('rsvp-status-msg').textContent));
  }]
];

await (async () => {
  try { await fetch(BASE_URL + '/Web.html'); } catch { console.error('Server tidak terjangkau di ' + BASE_URL); process.exit(2); }
  const browser = await launch();
  for (const vp of VIEWPORTS) for (const [name, fn] of tests) await test(vp, name, fn, browser);
  await browser.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
