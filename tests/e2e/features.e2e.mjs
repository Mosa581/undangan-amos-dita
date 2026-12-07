// Features E2E (FEAT-004): kalender .ics/Google, photobooth, Love Story, arch frame, pelestarian konten.
// Jalankan: node tests/e2e/features.e2e.mjs (butuh server statis di BASE_URL). Semua Apps Script di-mock.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BASE_URL, VIEWPORTS, SCREENSHOT_DIR, launch, newPage, gotoInvitation, closeAll, makeWishes, openInvitation, hasHorizontalOverflow } from './helpers.mjs';
const results = [];
async function test(vp, name, fn, browser) {
  const label = `[${vp.name}] ${name}`;
  let page;
  try {
    page = await newPage(browser, vp);
    page.state.onGet = () => ({ status: 200, json: { items: makeWishes(2), hasMore: false, nextBefore: null } });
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
async function readDownload(page, idx) {
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(`[data-ics="${idx}"]`).click()
  ]);
  const text = await readFile(await dl.path(), 'utf8');
  return { name: dl.suggestedFilename(), text };
}
const field = (ics, key) => (ics.split('\r\n').find(l => l.startsWith(key + ':')) || '').slice(key.length + 1);

const tests = [
  ['.ics: 2 acara (Pemberkatan, Resepsi) dengan waktu UTC, CRLF, dan UID benar; Martumpol tanpa tombol', async (page) => {
    await gotoInvitation(page);
    await openInvitation(page);
    const expected = [
      ['20270522T030000Z', '20270522T130000Z'],
      ['20270522T050000Z', '20270522T130000Z']
    ];
    assert.equal(await page.locator('[data-ics="0"]').count(), 0, 'Martumpol tanpa tombol ICS');
    const uids = new Set();
    for (let k = 0; k < 2; k++) {
      const i = k + 1;
      const { name, text } = await readDownload(page, i);
      assert.equal(name, `amos-dita-acara-${i + 1}.ics`);
      assert.ok(text.startsWith('BEGIN:VCALENDAR\r\n') && text.endsWith('END:VCALENDAR\r\n'));
      assert.ok(!/[^\r]\n/.test(text), 'semua baris harus CRLF');
      assert.equal(field(text, 'DTSTART'), expected[k][0]);
      assert.equal(field(text, 'DTEND'), expected[k][1]);
      assert.ok(field(text, 'DTEND') > field(text, 'DTSTART'), 'DTEND harus setelah DTSTART');
      assert.match(field(text, 'UID'), /^[\w.-]+@[\w.-]+$/);
      for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, 'baris > 75 oktet');
      assert.match(field(text, 'DTSTAMP'), /^\d{8}T\d{6}Z$/);
      uids.add(field(text, 'UID'));
      assert.ok(field(text, 'SUMMARY').length > 5);
      assert.ok(field(text, 'LOCATION').includes('\\,'), 'koma pada LOCATION harus di-escape');
    }
    assert.equal(uids.size, 2);
  }],
  ['Google Calendar: parameter tautan benar', async (page) => {
    await gotoInvitation(page);
    const hrefs = await page.$$eval('[data-cal] a', as => as.map(a => ({ href: a.href, rel: a.rel, target: a.target })));
    assert.equal(hrefs.length, 2);
    assert.equal(await page.$eval('[data-cal="0"]', el => el.children.length), 0, 'Martumpol tanpa tombol/tautan');
    const dates = ['20270522T030000Z/20270522T130000Z', '20270522T050000Z/20270522T130000Z'];
    hrefs.forEach((h, i) => {
      const u = new URL(h.href);
      assert.equal(u.origin + u.pathname, 'https://calendar.google.com/calendar/render');
      assert.equal(u.searchParams.get('action'), 'TEMPLATE');
      assert.equal(u.searchParams.get('dates'), dates[i]);
      assert.equal(u.searchParams.get('ctz'), 'Asia/Jakarta');
      assert.ok(u.searchParams.get('text').includes('Amos & Dita'));
      assert.ok(u.searchParams.get('location').length > 5);
      assert.equal(h.target, '_blank');
      assert.ok(h.rel.includes('noopener') && h.rel.includes('noreferrer'));
    });
  }],
  ['photobooth: tautan memakai PHOTOBOOTH_URL dengan ?to= terenkode', async (page) => {
    await gotoInvitation(page, '?to=' + encodeURIComponent('Budi & Siti'));
    const a = await page.$eval('#photobooth-link', el => ({ href: el.getAttribute('href'), target: el.target, rel: el.rel }));
    assert.equal(a.href, 'dispo.html?to=' + encodeURIComponent('Budi & Siti'));
    assert.equal(a.target, '_blank');
    assert.ok(a.rel.includes('noopener') && a.rel.includes('noreferrer'));
  }],
  ['photobooth: tanpa ?to= tautan polos; kosong -> section tersembunyi', async (page) => {
    await gotoInvitation(page);
    assert.equal(await page.$eval('#photobooth-link', el => el.getAttribute('href')), 'dispo.html');
    // Ubah konfigurasi lewat skrip mentah tidak mungkin (const); uji logika dengan salinan fungsinya.
    const hidden = await page.evaluate(() => {
      const src = [...document.scripts].map(s => s.textContent).join('\n');
      return /if \(!PHOTOBOOTH_URL\) \{ section\.classList\.add\('hidden'\); return; \}/.test(src);
    });
    assert.ok(hidden, 'guard PHOTOBOOTH_URL kosong harus ada');
  }],
  ['kalender: tanpa logika durasi 3 jam dan target hitung mundur tetap', async (page) => {
    await gotoInvitation(page);
    const src = await page.evaluate(() => [...document.scripts].map(s => s.textContent).join('\n'));
    assert.ok(!/EVENT_DURATION_MS/.test(src));
    assert.ok(src.includes("const targetDate = new Date('2027-05-22T10:00:00+07:00').getTime()"));
    const labels = await page.evaluate(() => document.body.textContent.replace(/\s+/g, ' '));
    assert.ok(labels.includes('12:00 WIB – 20:00 WIB') && !labels.includes('Selesai'));
    const mart = await page.evaluate(() => { const h = [...document.querySelectorAll('h3')].find(x => x.textContent.trim() === 'Martumpol'); return h.parentElement.textContent.replace(/\s+/g, ' '); });
    assert.ok(mart.includes('jam selesai menyusul') && !mart.includes('20:00'), mart);
  }],
  ['kalender: EVENTS Martumpol end null; mengisi end mengaktifkan DTSTART/DTEND tanpa perubahan lain', async (page) => {
    await gotoInvitation(page);
    const r = await page.evaluate(() => {
      const src = [...document.scripts].map(s => s.textContent).join('\n');
      const ev = src.match(/const EVENTS = \[([\s\S]*?)\n\s*\];/);
      const martLine = ev && ev[1].split('\n').find(l => l.includes("title: 'Martumpol"));
      const a = src.indexOf('function hasEnd(');
      const b = src.indexOf('function downloadICS(');
      if (!martLine || a < 0 || b < 0) return { missing: true };
      const fns = src.slice(a, b);
      const make = (end) => new Function('EVENTS', fns + '; const ev = EVENTS[0]; const out = { hasEnd: hasEnd(ev) }; if (out.hasEnd) { out.ics = buildICS(ev, 0); out.url = googleCalendarUrl(ev); } return out;')([{ title: 'Martumpol', start: '2027-05-08T10:00:00+07:00', end, location: 'X, Y' }]);
      return { martLine, before: make(null), after: make('2027-05-08T12:00:00+07:00') };
    });
    assert.ok(!r.missing, 'EVENTS/fungsi kalender tidak ditemukan');
    assert.ok(/end: null/.test(r.martLine), r.martLine);
    assert.equal(r.before.hasEnd, false);
    assert.ok(!('ics' in r.before), 'tanpa end tidak boleh ada DTEND');
    assert.equal(r.after.hasEnd, true);
    assert.ok(r.after.ics.includes('DTSTART:20270508T030000Z\r\n'));
    assert.ok(r.after.ics.includes('DTEND:20270508T050000Z\r\n'));
    assert.ok(r.after.url.includes('dates=20270508T030000Z%2F20270508T050000Z'));
  }],
  ['photobooth: klik membuka dispo.html?to= di tab baru (HTTP 200)', async (page) => {
    await gotoInvitation(page, '?to=' + encodeURIComponent('Budi & Siti'));
    const [popup] = await Promise.all([
      page.context().waitForEvent('page'),
      page.locator('#photobooth-link').evaluate(a => a.click())
    ]);
    const resp = await popup.waitForLoadState('domcontentloaded').then(() => popup.url());
    const u = new URL(resp);
    assert.equal(u.pathname, '/dispo.html');
    assert.equal(u.searchParams.get('to'), 'Budi & Siti');
    const status = (await page.context().request.get(u.origin + '/dispo.html')).status();
    assert.equal(status, 200);
    await popup.close();
  }],  ['Love Story: 4 item dari STORY, teks di-escape', async (page) => {
    await gotoInvitation(page);
    const items = await page.$$eval('#story-list li', ls => ls.map(l => l.textContent.replace(/\s+/g, ' ').trim()));
    assert.equal(items.length, 4);
    assert.ok(items[0].includes('2016') && items[0].includes('Awal Kisah'));
    assert.ok(items[1].includes('Wisuda'));
    assert.ok(items[2].includes('Lamaran'));
    assert.ok(items[3].includes('22 Mei 2027') && items[3].includes('Hari Pernikahan'));
    assert.ok(items.every(t => t.includes('[... menyusul]')));
    assert.equal(await page.$$eval('#gallery-grid figure', f => f.length), 7, 'galeri tetap 7 foto');
    assert.equal(await page.$$eval('.font-script', e => e.map(x => x.textContent.trim()).join('|')), 'The Couple|Love Story|Wedding Gift');
    assert.equal(await page.$$eval('use[href="#i-sprig"]', e => e.length), 3);
  }],
  ['bingkai lengkung (arch) terlihat dan membulat di atas', async (page) => {
    await gotoInvitation(page);
    for (const id of ['groom', 'bride']) {
      const info = await page.$eval(`img[data-photo="${id}"]`, img => {
        const f = img.parentElement; const cs = getComputedStyle(f); const r = f.getBoundingClientRect();
        return { overflow: cs.overflow, tl: parseFloat(cs.borderTopLeftRadius), bl: parseFloat(cs.borderBottomLeftRadius), w: r.width, h: r.height, ratio: img.getBoundingClientRect().height / img.getBoundingClientRect().width };
      });
      assert.equal(info.overflow, 'hidden');
      assert.ok(info.tl > 100 && info.bl === 0, JSON.stringify(info));
      assert.ok(info.w > 150 && info.h > 150);
      assert.ok(Math.abs(info.ratio - 1.25) < 0.02, 'rasio 4/5');
    }
  }],
  ['semua konten undangan lama tetap ada', async (page) => {
    await gotoInvitation(page);
    const html = await page.evaluate(() => document.body.textContent.replace(/\s+/g, ' '));
    for (const s of [
      'Amos Gomgom Christinus Panjaitan, S.T.', 'Sri Dewi Nandita Sari Siregar',
      'Bapak Binahar Panjaitan & Ibu Rosmery Simangunsong', 'Bapak Berton Siregar & Ibu Tiarma Sinurat',
      '@amosgcp', '@sdns_srg', '1 Korintus 13:4-7', 'Matius 19:6',
      'Kasih itu sabar', 'bukan lagi dua, melainkan satu',
      '708201003800503', '5865612009', 'Bank BRI', 'Bank BCA',
      'Martumpol', 'Pemberkatan Pernikahan', 'Resepsi Adat Batak', 'Sabtu, 8 Mei 2027', '12:00 WIB',
      'Gereja HKBP Balige', 'Gereja HKBP Hutanamora Ressort Sitorang', 'Halaman depan rumah keluarga',
      'Konfirmasi & Ucapan', 'Amplop Digital'
    ]) assert.ok(html.includes(s), 'hilang: ' + s);
    const maps = await page.$$eval('a[href*="maps.app.goo.gl"]', as => as.map(a => a.href));
    assert.deepEqual(maps, ['https://maps.app.goo.gl/pRG77EHHcXWwpZMG6', 'https://maps.app.goo.gl/CDwpHoJtaWR7iVGUA', 'https://maps.app.goo.gl/VJQ6pnWuhg8LZ1Uk8']);
    const ig = await page.$$eval('a[href*="instagram.com"]', as => as.map(a => a.href));
    assert.deepEqual(ig, ['https://instagram.com/amosgcp', 'https://instagram.com/sdns_srg']);
    const src = await page.evaluate(() => [...document.scripts].map(s => s.textContent).join('\n'));
    assert.ok(src.includes("new Date('2027-05-22T10:00:00+07:00')"));
    assert.equal(await page.$$eval('#bg-music source', s => s.length), 1);
    assert.ok(!/GALERIUNDANGANOFFICIAL/i.test(html));
  }],
  ['tanpa overflow horizontal + screenshot', async (page, vp) => {
    await gotoInvitation(page, '?to=Budi+Santoso');
    await openInvitation(page);
    assert.equal(await hasHorizontalOverflow(page), false);
    await page.locator('#story-list').scrollIntoViewIfNeeded();
    await page.evaluate(() => document.querySelectorAll('.fade-up').forEach(e => e.classList.add('visible')));
    await page.locator('#story-list').screenshot({ path: `${SCREENSHOT_DIR}/final-feat004-${vp.name}-story.png` }).catch(() => {});
    await page.locator('[data-photo="groom"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/final-feat004-${vp.name}-couple.png` });
    await page.locator('#photobooth-section').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/final-feat004-${vp.name}-photobooth.png` });
  }]
];

const browser = await launch();
for (const vp of VIEWPORTS) for (const [name, fn] of tests) await test(vp, name, fn, browser);
await browser.close();
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
