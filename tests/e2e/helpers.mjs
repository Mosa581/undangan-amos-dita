// Shared Playwright helpers (dev-only: npm install --no-save playwright).
// Semua trafik Apps Script di-mock dengan page.route; tidak pernah menyentuh endpoint live.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE_URL = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
export const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1280x800', width: 1280, height: 800 }
];
export const SCREENSHOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../.agents/tasks/screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

// PNG 1x1 untuk menggantikan foto Unsplash (tanpa internet)
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const BLOCKED_HOSTS = ['unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const JSON_HEADERS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

export async function launch() {
  return chromium.launch();
}

export function makeWishes(n, extra = {}) {
  return Array.from({ length: n }, (_, i) => ({
    id: n - i,
    name: 'Tamu ' + (n - i),
    attendance: i % 2 ? 'tidak_hadir' : 'hadir',
    message: 'Ucapan nomor ' + (n - i),
    ...extra
  }));
}

// Handler GET default: halaman berdasarkan ?limit&before dari daftar `all`
export function pagedHandler(all) {
  return ({ url }) => {
    const limit = Number(url.searchParams.get('limit')) || 10;
    const before = url.searchParams.get('before');
    const start = before ? all.findIndex(w => String(w.id) === before) + 1 : 0;
    const items = all.slice(start, start + limit);
    const hasMore = start + limit < all.length;
    return { status: 200, json: { items, hasMore, nextBefore: hasMore ? items[items.length - 1].id : null } };
  };
}

// state: { onGet(req)->{status,json|body,contentType}, onPost(req,...), gets:[], posts:[] }
export async function newPage(browser, vp, opts = {}) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    reducedMotion: opts.reducedMotion || 'no-preference',
    javaScriptEnabled: opts.javaScriptEnabled !== false,
    permissions: opts.permissions || []
  });
  const page = await context.newPage();
  const state = {
    gets: [], posts: [], blocked: [], errors: [],
    onGet: pagedHandler(makeWishes(3)),
    onPost: () => ({ status: 200, json: { ok: true } })
  };
  page.state = state;

  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (BLOCKED_HOSTS.includes(url.hostname)) {
      state.blocked.push(url.hostname);
      return route.abort();
    }
    if (url.hostname === 'images.unsplash.com') {
      return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL });
    }
    if (url.hostname === 'script.google.com' || url.hostname === 'script.googleusercontent.com') {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: JSON_HEADERS });
      const isPost = req.method() === 'POST';
      const info = { url, body: isPost ? req.postData() : null, headers: req.headers() };
      (isPost ? state.posts : state.gets).push(info);
      const r = await (isPost ? state.onPost : state.onGet)(info);
      if (r === 'hang') return; // tidak pernah dijawab (uji timeout)
      return route.fulfill({
        status: r.status,
        headers: JSON_HEADERS,
        contentType: r.contentType || 'application/json',
        body: r.body !== undefined ? r.body : JSON.stringify(r.json)
      });
    }
    if (url.origin !== new URL(BASE_URL).origin) return route.abort(); // jaringan luar lain tidak diizinkan
    return route.continue();
  });

  page.on('pageerror', err => state.errors.push('pageerror: ' + err.message));
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const loc = msg.location().url || '';
    // Resource yang sengaja diblokir/di-mock error (host eksternal) bukan kegagalan aplikasi
    if (/Failed to load resource/.test(msg.text()) &&
        (BLOCKED_HOSTS.some(h => loc.includes(h)) || /script\.google/.test(loc))) return;
    state.errors.push('console.error: ' + msg.text());
  });
  page.on('response', res => {
    if (res.url().startsWith(BASE_URL) && res.status() >= 400) state.errors.push(`HTTP ${res.status()} ${res.url()}`);
  });
  return page;
}

export async function gotoInvitation(page, query = '') {
  await page.goto(`${BASE_URL}/Web.html${query}`, { waitUntil: 'load' });
}

export async function openInvitation(page) {
  await page.locator('#cover-gate button').click();
  await page.waitForFunction(() => document.getElementById('cover-gate').inert === true);
}

export async function hasHorizontalOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1 ||
    document.body.scrollWidth > window.innerWidth + 1);
}

export async function closeAll(page) {
  await page.context().close();
}
