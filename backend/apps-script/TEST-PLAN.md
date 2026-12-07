# Real backend test plan (Google Apps Script, Sheet, Drive)

**Not executed by the agent: no Google access.** The machine used to prepare this code has no authenticated Google toolchain (clasp not installed, no clasp login file) and the repo holds no test deployment URL. Everything below is for the owner to run. Until the table at the end is filled in, treat the backend as never run on Google.

## Prerequisites

- A COPY of the guest Google Sheet (File > Make a copy). Never the live sheet.
- A NEW Apps Script project bound to or pointing at that copy. Never the live script.
- A private Drive folder created only for tests.
- Never use `APPS_SCRIPT_URL` from `Web.html` or `admin.html`. The runner refuses that URL.

## Setup

1. Copy the sheet. Note the ID of the copy.
2. Create a new Apps Script project and paste `Code.gs`.
3. Script Properties (Project Settings), names only listed in `script-properties.example`:
   - `ADMIN_TOKEN`, or better `ADMIN_TOKEN_HASHES` generated with `node tools/hash-admin-token.mjs` (the plain token never goes into source control).
   - `SHEET_ID` = ID of the copied sheet.
   - `GIFT_PROOF_FOLDER_ID` = the private test folder.
   - `GIFT_PROOF_RETENTION_DAYS` = `90` (set `1` only for T18).
4. Run any function once and accept the authorization scopes (Sheets and Drive) on an account you own.
5. Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone. Copy the new test `/exec` URL.

## Running the runner

PowerShell, from the project root:

```
$env:TEST_URL = "<test /exec url>"; $env:ADMIN_TOKEN = "<test token>"; node tools/test-real-backend.mjs
Remove-Item Env:TEST_URL, Env:ADMIN_TOKEN
```

Add `--slow` to include T13 (waits about 35 s). `--list` prints the cases without any network call. The runner prints only PASS/FAIL and case numbers. It uses made-up names starting with "ZZ-Test " and a built-in 1x1 PNG. It covers T01-T10, T12, T13 (with `--slow`) and T17. T11, T14-T16 and T18-T31 are manual (T21-T33 cover the hardening: error boundary, formula safety, RSVP ownership, atomic proof, pagination, concurrency, in-app browser, Disposable Cam).

## Cases

| # | Steps | Expected |
|---|-------|----------|
| T01 | Open the test `/exec` URL in a browser (GET). | JSON with `meta.features` containing `gift`. No gift rows, amounts, masked accounts or proof data. |
| T02 | POST `gift_submit` with valid name, method `bri`, amount 100000, new id. | `{ok:true,duplicate:false}`. One new `Pending` row in `Gifts`. |
| T03 | Submit with name of 1 character, then 81 characters, then with control characters. | `{ok:false}` with "Nama pengirim harus 2 sampai 80 karakter." or "Data mengandung karakter yang tidak diperbolehkan." No row. |
| T04 | Submit with method `nope`. | "Metode hadiah tidak valid." No row. |
| T05 | Submit amount `-5`, `1.5`, `abc`. | "Nominal harus berupa angka bulat." or "Nominal tidak valid." No row. |
| T06 | Submit reference `bad<script>` and one of 61 characters. | "Referensi maksimal 60 karakter (huruf, angka, spasi, titik, garis, garis miring)." No row. |
| T07 | Submit with a small PNG or JPEG proof. | `ok:true`. File appears in the private Drive folder, named by gift id. In Drive the file and folder show "Restricted". No link or file id in any response. A non-image or oversize (>400 KB) proof is refused with "Bukti transfer harus berupa gambar JPEG, PNG, atau WebP." or "Bukti transfer terlalu besar (maksimal 400 KB)." |
| T08 | As admin POST `gift_proof` for the row from T07. | `{ok:true,mime,data(base64),expiresInSeconds:60}`. No URL. Decoded bytes open as the image. |
| T09 | POST `gift_list` and `gift_proof` with no token and with a wrong token. | `{ok:false,error:"Akses ditolak."}` (or "Terlalu banyak percobaan." after repeats). |
| T10 | Send 8 or more requests with different wrong tokens, then one with the valid token. | The valid token still returns `ok:true`. One failing user never locks out an administrator. |
| T11 | Send the same wrong token repeatedly. | After a few free failures, answers become "Terlalu banyak percobaan." and the wait grows. |
| T12 | POST the same `gift_submit` body (same id) twice. | Second answer `duplicate:true`. Still one row. |
| T13 | Submit a gift, wait over 30 s, submit again with the same name, method, amount and a NEW id. | Both stored. `Gifts` has 2 rows. |
| T14 | Two different senders submit the same method and reference. | Both stored. `gift_list` shows `possibleDuplicate:true` on the later one. The guest sees nothing unusual. |
| T15 | Submit the same data with two different ids within 8 s. | Second answer `duplicate:true`. One row. |
| T16 | Use a named token (`ADMIN_TOKEN_HASHES` entry with a label), call `gift_status` to Verified. | `GiftAudit` row shows the server-resolved label as Reviewer. No token in the sheet. |
| T17 | As admin POST `gift_purge` without `dryRun`. | `{ok:true,dryRun:true,retentionDays,eligible:<n>}`. Nothing changes. |
| T18 | Set `GIFT_PROOF_RETENTION_DAYS=1`. In the COPY sheet set a Verified row's `StatusAt` to 3 days ago. POST `gift_purge` with `dryRun:false`. | Proof file is in the Drive trash. `ProofFileId` is empty. The row remains. A `GiftAudit` row `[time, id, "proof", "purged", label]` is added. Reset the property afterwards. |
| T19 | Make a `Pending` row with a proof older than retention. Run T18's purge. | The Pending row's file is untouched. |
| T20 | Set `GIFT_ENABLED=false`, redeploy a new version. Submit a gift and GET. | Submit: "Fitur konfirmasi hadiah belum tersedia." `meta.features` no longer has `gift`. Restore the property afterwards. |
| T21 | Error boundary. (a) POST body `not json`. (b) Temporarily set `SHEET_ID` to a wrong value, redeploy a new version, then GET and POST an RSVP. Restore afterwards. | (a) `{ok:false,error:"Permintaan tidak valid."}`. (b) Both answer JSON `{ok:false,error:"Terjadi gangguan pada server. Silakan coba lagi nanti."}` (GET without `items`). Never an HTML page. |
| T22 | Formula safety on real Sheets. Submit RSVP name `=1+1`, message `+SUM(1)` and a second one with name `-Test` and message ` @x`. Look at the cells and at the GET output. | No cell shows a calculated value. Column `Key` starts with `k1:`. Cells B and E may or may not show the apostrophe, depending on Sheets. GET must return `=1+1` and `+SUM(1)` **without** an apostrophe in both cases, because `plain_()` strips the neutralizing apostrophe on output (also in `export` and `gift_list`). Submitting the same `=1+1` name again updates the same row (`updated:true`). Record in Notes whether the apostrophe is visible in the cell. If GET still shows one, stop and report it. |
| T23 | Ownership. In browser A (or via the runner) submit name "ZZ-Test Owner" with `owner` = 24 random chars. From browser B, or a private window with another `owner`, submit the same name. Then submit again from A. | B: `{ok:false}` with the friendly text "Nama ini sudah tercatat dari perangkat lain atau browser lain (misalnya link dibuka dulu di WhatsApp, lalu pindah ke Chrome atau Safari). Untuk mengubah kehadiran, silakan hubungi mempelai. Jika Anda orang yang berbeda ... tambahkan pembeda pada nama ...", shown in the red status box of the page. The row is unchanged. A: `updated:true`. Column `Owner` holds `o1:` + hash, never the secret. |
| T24 | Legacy sheet. Use a COPY of the live sheet with the old columns (no `Status`/`Key`/`Owner`). GET, then submit an RSVP with the name of an existing old row. | Header gets `Status`, `Key`, `Owner` added; old wishes still list; the same-name RSVP updates the old row (no duplicate) and now has a `k1:` key. Check that old rows with an empty `Status` are still shown. |
| T25 | Concurrency. From one machine send 10 RSVPs in parallel with different names (`Promise.all`), then 5 in parallel with the same name. | 10 rows, none lost or overwritten. The 5 same-name requests end with at most 1 row for that name (others answered "Terlalu cepat" or `updated:true`). No HTML responses. |
| T26 | Atomicity of proofs. In the TEST project only, add `throw new Error('x');` right before `sh.appendRow([` in `handleGiftSubmit_`, redeploy, submit a gift with a proof, then remove the line. | Answer is the JSON error "Terjadi gangguan pada server...". The uploaded file is in the Drive trash, not in the private folder. No `Gifts` row. |
| T27 | Pagination. Create at least 5 gifts. POST `gift_list` with `limit:2`, then with `before` = the returned `nextBefore`, until `hasMore` is false. Open `admin.html` against the test URL with 205+ rows if you can seed them. | Newest first, no repeats or gaps, last page `hasMore:false`. In `admin.html` "Muat lebih banyak" appears only when `hasMore` is true. |
| T28 | `gift_status` reviewer. With a named token, set a status while typing another label in `admin.html`. | Response and UI show the server label (token label). Sheet and `GiftAudit` agree. |
| T29 | Purge audit. Make 3 eligible rows (as in T18), run `gift_purge` with `dryRun:false`. | `purged:3`, 3 `GiftAudit` rows, and the execution log shows no repeated sheet opens. |
| T30 | Load. Seed about 500 RSVP rows (copy rows in the test sheet). Time GET `?limit=10` and 20 parallel GETs. Use `before` pages from the middle. | Each GET answers within about 2 s with correct pages; no quota errors. If slow, add CacheService caching of page 1 (not implemented). |
| T32 | In-app browser. Open the test invitation link inside WhatsApp (in-app browser), send an RSVP, then use "Buka di browser" (Chrome on Android, Safari on iPhone) and send the same name with another answer. Also try the same name from a second phone. | The second browser/phone gets the T23 message (the page also shows the hint "Ingin mengubah jawaban nanti? Kirim ulang dari browser yang sama..." above the button). Sending from the same browser as before updates (`diperbarui`). With a different name the RSVP is stored. Note on each device whether `localStorage` survived (some in-app browsers do not share storage with the system browser). The couple can free a name by emptying the `Owner` cell of that row. |
| T33 | Disposable Cam (`dispo.html`, separate camera backend, source not in this repo). On Android and iPhone open `dispo.html?to=Nama`: pick "Ambil foto" and "Galeri/Pilih foto". Send one photo. Turn off the network and send again. View the page source. | Both camera and gallery are offered (no rear-camera lock). Photo appears in the gallery. Offline or a server error shows a readable message and re-enables the button. Source has `robots noindex, nofollow` and `referrer no-referrer`. The 4-photo quota is client-side only (known limit). |
| T31 | Full guest journey on a real phone with a test copy of `Web.html` and `admin.html` pointing at the test URL: open invitation link with `?to=`, RSVP, edit RSVP, wishes list, gift with proof, music, calendar buttons, `dispo.html`; then review the gift in `admin.html`. | Everything works, no console errors, pesan error ramah saat offline. |

## Results (fill in)

| Case | PASS/FAIL | Date | Tester | Notes |
|------|-----------|------|--------|-------|
| T01 | | | | |
| T02 | | | | |
| T03 | | | | |
| T04 | | | | |
| T05 | | | | |
| T06 | | | | |
| T07 | | | | |
| T08 | | | | |
| T09 | | | | |
| T10 | | | | |
| T11 | | | | |
| T12 | | | | |
| T13 | | | | |
| T14 | | | | |
| T15 | | | | |
| T16 | | | | |
| T17 | | | | |
| T18 | | | | |
| T19 | | | | |
| T20 | | | | |
| T21 | | | | |
| T22 | PASS (GET) | 2026-12-07 | Owner, desktop browser (Chrome-based) | Nama `=1+1` dan ucapan `+SUM(1)` tampil sebagai teks tanpa apostrof di daftar ucapan (output GET). Hint "browser yang sama" tampil, jadi fitur `owner` terdeteksi. BELUM dicatat: tampilan sel di Sheet (apostrof terlihat atau tidak). |
| T23 | PASS | 2026-12-07 | Dua browser/perangkat (jenis tidak dicatat) | Nama `=1+1` dikirim ulang dari browser lain ditolak dengan pesan ramah penuh. Baris di Sheet tidak berubah (dikonfirmasi pemilik). Dari browser asal, pembaruan berhasil dan sel ucapan berubah (dikonfirmasi pemilik). |
| T24 | | | | |
| T25 | | | | |
| T26 | | | | |
| T27 | | | | |
| T28 | | | | |
| T29 | | | | |
| T30 | | | | |
| T31 | | | | |
| T32 | | | | |
| T33 | | | | |

## Mobile matrix (T31-T33)

| Device | Browser | RSVP + edit | Wishes | Gift + proof | Music/calendar | Disposable Cam |
|---|---|---|---|---|---|---|
| Android | Chrome | | | | | |
| Android | WhatsApp in-app browser | | | | | |
| iPhone | Safari | | | | | |
| iPhone | WhatsApp in-app browser | | | | | |

Use the test URL only. Music may need one tap on iOS. Note the iOS photo-picker behaviour for proofs and camera photos.

## Go-live (only after the table above is green and the owner approves)

1. **Backend.** In the production Apps Script project paste the tested `Code.gs`. Set Script Properties (`ADMIN_TOKEN_HASHES` with named tokens, `SHEET_ID`, `GIFT_PROOF_FOLDER_ID`, optionally `GIFT_PROOF_RETENTION_DAYS`; leave `ADMIN_TOKEN` empty). Back up the live Sheet first (File > Make a copy). Then Deploy > Manage deployments > Edit > **New version** (saving code alone does not change the `/exec` behaviour). Keep the previous version number for rollback.
2. **Verify live read-only.** Open the live `/exec?limit=1`: `meta.features` must contain `owner` and `gift`; the `RSVP` header gets `Status`, `Key`, `Owner` added automatically. Do not post test data to the live sheet.
3. **Frontend config.** Put the real domain in `site.config.json` (`{"siteUrl":"https://<domain>"}`), then run, in this order: `npm run build:css`, `npm run build:seo`, `npm run check:prod` (must exit 0), `npm test`.
4. **Build the upload folder:** `npm run build:dist` (add `-- --with-admin` only if `admin.html` must live on the public host). It refuses while `check:prod` fails, copies only `Web.html`, `dispo.html` and `assets/` (css, music, img without `README.txt`), checks that no forbidden file slipped in, and prints warnings for leftover placeholders (Unsplash photos, "menyusul", `site-url-not-set.invalid`, the old Apps Script URL). Upload the contents of `dist/` and nothing else.
5. **Never upload:** `Referensi.html`, `.agents/`, `backend/`, `tests/`, `tools/`, `node_modules/`, `src/`, `package*.json`, `serve.json`, `site.config.json`, guest CSV files, any `*.bak` or backup folder.
6. **After upload.** Open the live link on one Android and one iPhone, send one real RSVP with your own name, check the Sheet row (`Key` starts with `k1:`, `Owner` starts with `o1:`), check the WhatsApp link preview (use a fresh URL if cached), then send links in small batches.
7. **Rollback.** Backend: Manage deployments > Edit > choose the previous version. Frontend: re-upload the previous files. `GIFT_ENABLED=false` turns the gift form off without a redeploy.

## Cleanup

- Delete the `ZZ-Test` rows (and test rows in `GiftAudit`) from the copied sheet.
- Move the test files in the private folder to the trash, then delete the folder.
- Remove or rotate the test token in Script Properties.
- Undeploy the test deployment (Deploy > Manage deployments > Archive).
- Close the PowerShell session or run `Remove-Item Env:TEST_URL, Env:ADMIN_TOKEN`.
