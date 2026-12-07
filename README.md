# Wedding Invitation
Static wedding invitation (no framework). `Web.html` is the invitation, `dispo.html` is the separate Disposable Cam page, `admin.html` is the private gift review page. `Referensi.html` is a third-party design reference and is not part of the site.

## Config points
- `Web.html` CONFIG block (top of the script):
  - `APPS_SCRIPT_URL`: RSVP, wishes and gift confirmation endpoint.
  - `GIFT_METHODS`: array of `{id, label}` (currently `bri`, `bca`). No account numbers go here. Ids must match the backend constant `GIFT_METHODS` in `Code.gs`.
  - `GIFT_PROOF_MAX_BYTES`, `GIFT_PROOF_MAX_DIM`, `GIFT_COOLDOWN_MS`: proof compression target, max image side and client cooldown.
  - `PHOTOBOOTH_URL`: default `dispo.html`; set the real URL if hosted elsewhere, `''` hides the section.
  - `PHOTOS` and `GALLERY`: swap photo URLs.
  - `EVENTS`: per-event `start` and `end` (see Calendar).
- `site.config.json`: `siteUrl` (the public origin). Applied to `Web.html` by `npm run build:seo`. Do not edit the generated `SEO:BEGIN/END` and `SITE_URL:BEGIN/END` regions by hand.
- `dispo.html`: `CAM_SCRIPT_URL`.
- `admin.html`: `APPS_SCRIPT_URL` (use the test URL while testing, production URL when live).
- Personalized link: `Web.html?to=Nama%20Tamu`.

## Build
```
npm install
npm run build:css
```
Tailwind is built locally into `assets/css/tailwind.css` (checked in). Rebuild after any class change in `Web.html` or `admin.html`.

## Gift Confirmation
Guest flow (section "Konfirmasi Hadiah" in `Web.html`, below the Amplop card with the account numbers): choose a method from `GIFT_METHODS`, enter sender name, optional amount, optional transaction reference, optional proof image. The image is resized and re-encoded to JPEG in the browser (target 300 KB). The form shows a thank-you message on success and an error message on failure. It never asks for a PIN, password or OTP. A submission is only a confirmation: the server stores it as `Pending` and never marks a transfer as verified by itself.

Feature detection: the form appears only when the backend GET response has `gift` in `meta.features`. Against the current live backend (no `meta`) the page shows "unavailable" text instead of the form. The same happens if the GET fails, or if the backend has `GIFT_ENABLED=false`. The backend contract is in `backend/CONTRACT.md`.

## Admin page
`admin.html` lists gift confirmations (sender, guest reference, method, masked account, amount, time, status) and lets an administrator set Pending, Verified or Rejected and open the proof image.
- The admin token (Script Property `ADMIN_TOKEN`) is typed at runtime. It is kept in memory, or in `sessionStorage` only if "remember" is ticked. It is never in the file.
- The page is `noindex`, uses its own CSP and is not linked from the guest page.
- Host it only where you want it reachable, or keep it off the public host and open it locally (`npx serve .` then `http://localhost:3000/admin.html`, or open the file directly).
- The token is the only protection. The backend throttles wrong tokens per token fingerprint (one wrong guess does not lock out other administrators), but use a long random token and change it if it leaks.

### Admin auth evaluation
- **Shared token (`ADMIN_TOKEN`)**: acceptable for isolated testing only. Keep it in Script Properties, never in source control.
- **Implemented for production: named hashed tokens** (`ADMIN_TOKEN_HASHES`, a JSON object `{"label":"hash"}`). Each administrator gets a random token; only its SHA-256 hash is stored in Script Properties and the label appears in the `GiftAudit` sheet. Why: cheap, no extra infrastructure, a leaked token can be revoked on its own, and the audit shows who reviewed. Generate and hash with `tools/hash-admin-token.mjs`.
- **Rejected: Google sign-in / OAuth** through `Session.getActiveUser`. It needs the web app to run as the user accessing it and, for reliable identities, Google Workspace. It also breaks the current public POST pattern used by the guest page.
- **Rejected: per-user passwords and sessions.** Too heavy for a small wedding site (password storage, reset, session expiry).
- **Trade-offs:** tokens are still bearer secrets; Apps Script gives no client IP, so throttling is per token fingerprint plus a small global slowdown; rotation means editing `ADMIN_TOKEN_HASHES`. Whether to adopt per-admin tokens in production is an owner decision.

## Calendar configuration
Each event in the `EVENTS` array of `Web.html` has an explicit `start` and `end` (ISO with `+07:00`, timezone Asia/Jakarta). The confirmed end time of 20:00 WIB applies only to 22 May 2027 (Pemberkatan and Resepsi). Start times are unchanged. ICS files and Google Calendar links are generated from these values (Google links add `ctz=Asia/Jakarta`). An event with an invalid schedule gets no calendar buttons. **PENDING:** the Martumpol (8 May 2027) end time is not confirmed, so its `end` is `null` and the page shows "jam selesai menyusul". Calendar buttons are hidden for Martumpol until `end` is set, because a Google Calendar link needs an end and an ICS without `DTEND` would be a zero-length event: both would invent or misstate a time. Once the end time is confirmed, set `end` in that one `EVENTS` line (ISO with `+07:00`) and update the label text in the Martumpol card; the buttons then appear with no other change.

## Site URL and SEO
Domain candidate: `amosdita.com` (**NOT yet confirmed as owned or registered**). `siteUrl` in `site.config.json` stays EMPTY until the owner finishes this checklist. A hostname cannot contain an ampersand or spaces.

Owner checklist:
1. Check availability or ownership yourself at a registrar or via WHOIS/RDAP.
2. Register or confirm the domain and record who owns it.
3. Point DNS (A or CNAME) to the hosting and wait for propagation.
4. Enable HTTPS and check that `https://amosdita.com` loads.
5. Only then set `site.config.json` to `{"siteUrl":"https://amosdita.com"}`, run `npm run build:seo`, `npm run check:prod` (must exit 0) and `npm test`, then deploy.
6. Re-scrape the WhatsApp preview (see the post-deploy checklist).

Steps in detail:
1. (See the owner checklist above.)
2. Set `siteUrl` in `site.config.json` (`https://` origin only: no path, no trailing slash, no `http://`).
3. Run `npm run build:seo`. It rewrites canonical, Open Graph and Twitter tags and `SITE_URL` in `Web.html`.
4. Run `npm run check:prod`. It must pass before publishing. While `siteUrl` is empty it fails with "siteUrl kosong atau masih placeholder", and `Web.html` carries the placeholder `https://site-url-not-set.invalid` in its metadata so no wrong URL is published. `node tools/apply-site-url.mjs --check` (no `--production`) only warns.
5. `<meta name="robots" content="noindex,nofollow">` stays: the invitation is private, so search engines will not index it. WhatsApp previews do not depend on it.

### og-cover regeneration
`assets/img/og-cover.jpg` (1200x630) is generated. Do not edit it by hand. Regenerate with `npm run build:og` (renderer in `tools/og/`) and check the result visually.

### Post-deploy checklist
- Open the real URL; confirm `Web.html` loads and `?to=Nama` works.
- View source: canonical, `og:url`, `og:image` and `twitter:image` use the real domain.
- Open `<site>/assets/img/og-cover.jpg` directly: status 200 and `Content-Type: image/jpeg`.
- WhatsApp preview can only be verified on the real domain: send the link to yourself or a test chat. WhatsApp caches previews, so re-share with a changed query string (for example `?v=2`) to refresh.
- Facebook Sharing Debugger: paste the URL and press "Scrape Again".
- Check RSVP, wishes, gift form (against the intended backend), calendar buttons and the photobooth link.

## Test
```
npm test
```
Currently 100 tests (`node --test`). Related docs and tools: `backend/PRIVACY-RETENTION.md` (proof retention and deletion), `backend/apps-script/TEST-PLAN.md` (manual real-Google test plan), `tools/hash-admin-token.mjs` (admin token hashing), `tools/test-real-backend.mjs` (runner for a separate TEST deployment; refuses the live URL). Runs Node tests for the Apps Script backend with mocked Google services (`tests/backend/`) and for the tools, SEO, regression and docs checks (`tests/tools/`). These tests do not run on Google infrastructure.

Browser (Playwright) e2e tests use a static server and mocked Apps Script traffic (no live URL is called). In one terminal: `npx --yes serve -l 5173 .`. In another, run each script:
```
node tests/e2e/core.e2e.mjs
node tests/e2e/contract.e2e.mjs
node tests/e2e/features.e2e.mjs
node tests/e2e/gift.e2e.mjs
node tests/e2e/admin.e2e.mjs
```
Stop the server afterwards.

## Guest links
```
node tools/generate-links.mjs tools/guests.sample.csv --base-url https://your-domain/Web.html --out links.csv
```
Input columns: `name[,phone][,category]`. Output: invitation link and a `wa.me` WhatsApp link per guest. Keep real guest CSVs out of version control (`.gitignore` covers `guests*.csv`).

## Deploy
### Static site
Run `npm run build:css`, `npm run build:seo` and `npm run check:prod` first.

Upload only: `Web.html`, `dispo.html`, `assets/` (`assets/css/tailwind.css`, `assets/music/`, `assets/img/` including `og-cover.jpg`). Add `admin.html` only if the owner wants the admin page on the public host (otherwise keep it local).

Do not ship: `Referensi.html`, `.agents`, `node_modules`, `src`, `tests`, `tools`, `backend`, `site.config.json`, `serve.json`, `package*.json`, backups, real guest CSV files.

Run `npm run build:dist` to create `dist/` with only the publishable files (it refuses while `check:prod` fails). The full real-Google test list (T01-T33), the phone matrix and the go-live and rollback steps are in `backend/apps-script/TEST-PLAN.md`. `dispo.html` offers camera or gallery (no `capture` lock), is `noindex` and sends no referrer.

Before publishing:
- Set the site URL as described in "Site URL and SEO".
- `PHOTOBOOTH_URL`, `PHOTOS` and `GALLERY`: use your own photos (optimised JPEG/WebP).
- If you add a new external host (fonts, images, endpoint), add it to the Content-Security-Policy `<meta>` in `<head>`.

### Backend (NOT DEPLOYED)
The live RSVP/wishes Apps Script is unchanged and the site works with it as is (the gift form then shows as unavailable). `backend/apps-script/Code.gs` adds validation, duplicate update, rate limit, moderation, "Masih Ragu", admin stats/export and gift confirmation with admin review. Nothing has been deployed by the agent. Follow `backend/apps-script/README.md`: separate test deployment first, then switch to production, with rollback steps. It has only been tested with mocked Google services.
