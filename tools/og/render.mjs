// Render tools/og/og-cover.html (1200x630) ke assets/img/og-cover.jpg dengan Playwright chromium.
// Pakai: node tools/og/render.mjs   (atau npm run build:og)
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../../assets/img/og-cover.jpg');
const MAX_BYTES = 280000;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(resolve(HERE, 'og-cover.html')).href);
  await page.evaluate(() => document.fonts.ready);
  let buf = null;
  for (let q = 90; q >= 60; q -= 5) {
    buf = await page.screenshot({ type: 'jpeg', quality: q, clip: { x: 0, y: 0, width: 1200, height: 630 } });
    if (buf.length <= MAX_BYTES) break;
  }
  if (!buf || buf.length > MAX_BYTES) {
    console.error('ERROR: og-cover.jpg masih terlalu besar: ' + (buf ? buf.length : 0) + ' byte');
    process.exitCode = 1;
  } else {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, buf);
    console.log('Ditulis ' + OUT + ' (' + buf.length + ' byte)');
  }
} finally {
  await browser.close();
}
