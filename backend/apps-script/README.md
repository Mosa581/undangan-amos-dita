# Apps Script backend (RSVP, wishes, gift confirmation)

> **NOT DEPLOYED.** The agent that prepared this code cannot create Google deployments, and nothing has been deployed. The code has **never run on Google infrastructure**. It was only tested in Node with mocked Google services (`npm test`). The live backend used by `Web.html` is separate and unchanged. Every step below is done by the owner.

Wire format: `../CONTRACT.md`. Script Properties: `script-properties.example` (placeholders only, never commit real values).

## Google authorization scopes
On the first run Google asks you to authorize the script. It needs Google Sheets (`SpreadsheetApp`) and Google Drive (`DriveApp`, used to store transfer proof images). Review the prompt and accept only on an account you own.

## Retention and deletion
See `../PRIVACY-RETENTION.md` (Indonesian). Admin action `gift_purge` (dry run by default) trashes old proofs of Verified/Rejected gifts. The function `purgeExpiredProofs()` is for an OPTIONAL time-driven trigger that the owner installs manually; it is off by default and nothing is deleted automatically.

## Privacy note about Drive files
Proof images are stored in a private Drive folder (`GIFT_PROOF_FOLDER_ID`, or "Gift proofs (private)" created on first use). The code never changes sharing. Do not share that folder or its files, and do not move them to a shared drive. Admins see a proof only through `admin.html` (action `gift_proof`, token required, base64 returned, no Drive link). Anyone with Drive access to the owner account can still open the files, so protect that account with 2-step verification.

## Separate TEST deployment (do this first)
Never open or edit the live script for testing.
1. Open the live Google Sheet, File > Make a copy. The test uses its own data.
2. Create a NEW Apps Script project (script.google.com > New project), or open Extensions > Apps Script from the copy. Do not open the live script.
3. Paste `Code.gs` over the default file.
4. Project Settings > Script properties:
   - `ADMIN_TOKEN`: a new long random string, different from production (shared token, isolated testing only). For named administrators set `ADMIN_TOKEN_HASHES` instead (JSON object `{"label":"hash"}`); create tokens and hashes with `node tools/hash-admin-token.mjs` (see its header for usage). Never put token values in source control.
   - `GIFT_PROOF_RETENTION_DAYS` (optional, default 90): see `../PRIVACY-RETENTION.md`.
   - `SHEET_ID`: ID of the copied sheet (needed when the project is not bound to the copy).
   - `GIFT_PROOF_FOLDER_ID` (optional): ID of a private test Drive folder.
5. Run any function once from the editor to complete the authorization pass.
6. Deploy > New deployment > Web app. Execute as: **Me**. Who has access: **Anyone**. Copy the `/exec` URL.
7. Put the URL in `APPS_SCRIPT_URL` in a LOCAL copy of `Web.html` and in `admin.html`. Do not commit or publish test URLs if you prefer to keep them private. Keep the production URL in the files you upload.
8. Smoke tests (use made-up names, never real guests):
   - GET `<exec-url>?limit=1`: `meta.features` includes `gift`.
   - Submit a test gift from the local `Web.html` (section "Konfirmasi Hadiah"). Check the `Gifts` sheet has a row with status `Pending`.
   - Submit one with a proof image. Check the file is in the private folder and is not shared.
   - Open `admin.html`, enter the test `ADMIN_TOKEN`. The list shows the row with masked account (last 4 digits), method, amount and time.
   - Change the status to Verified and back. Check the `GiftAudit` sheet got rows.
   - Open the proof from the admin page. A wrong token shows "Akses ditolak."
   - Rate limit: submit the same name twice within 30 s and expect "Terlalu cepat...".
   - Idempotency: resend the exact same payload (same `id`) and expect `duplicate: true` with no new row. A legitimate repeated gift (same name, method and amount but a new `id`, after the rate-limit window) must create a new row.
   - Flag: a second gift with the same transaction reference or the same proof image is stored but gets Flag `possible_duplicate` (badge in `admin.html`); it is never rejected.
   - Admin throttle: wrong tokens are throttled per token fingerprint. A failing token must not stop a valid administrator token from working.
   - GET never returns gift data.

## Switch to production
Decide between two options after the test deployment passes:
- **Keep the URL (recommended):** back up the old script source (copy it into a text file) and the live sheet (File > Make a copy). Paste the new `Code.gs` in the production script, set the production `ADMIN_TOKEN` (and `SHEET_ID`, optional `GIFT_PROOF_FOLDER_ID`), then Deploy > Manage deployments > Edit (pencil) > Version: New version > Deploy. The `/exec` URL stays the same, so `Web.html` needs no change.
- **New URL:** deploy as a new Web app and set `APPS_SCRIPT_URL` in `Web.html` and `admin.html` to it, then re-upload.

Then re-run the smoke tests against production with a test name, and delete the test rows (and test proof files) afterwards. `admin.html` must contain the production URL, never the test URL.

## Rollback
- **Same URL:** Deploy > Manage deployments > Edit > Version: choose the previous version (versions are immutable) > Deploy. Or paste the backed-up old source and deploy a new version.
- **New URL:** restore the old `APPS_SCRIPT_URL` in `Web.html` and `admin.html` and re-upload.
- New properties (`ADMIN_TOKEN_HASHES`, `GIFT_PROOF_RETENTION_DAYS`) are only read; unset them to return to the earlier behaviour. The `Gifts` sheet gets three extra header columns (`TxnKey`, `ProofHash`, `Flag`, columns 14-16) added automatically on first use; they can stay after a rollback. The `Gifts` and `GiftAudit` sheets and the proof files are additive. Rolling back does not remove RSVP or wishes data. The guest page detects the missing `gift` feature and shows the gift form as unavailable.
- Revoke admin access at any time by changing `ADMIN_TOKEN` or removing an entry from `ADMIN_TOKEN_HASHES`. Turn the gift feature off without redeploying by setting `GIFT_ENABLED` to `false`.

## Sheet layout
RSVP sheet: `Timestamp | Name | Attendance | Guests | Message | Status | Key`. If your existing sheet has a different layout, migrate a copy first. Rows without a Status value are treated as `approved`. Gifts are stored in the separate `Gifts` and `GiftAudit` sheets (see the contract).

## Behaviour
See `../CONTRACT.md`. The legacy request body from `Web.html` is accepted unchanged.

## Tes backend nyata

> **NOT DEPLOYED / never run on Google.** The real-Google test has not been executed by the agent. Use a COPY of the sheet and a separate test deployment, never the live script. Manual cases and setup: [TEST-PLAN.md](TEST-PLAN.md). Runner (reads TEST_URL and ADMIN_TOKEN from the environment, refuses the live URL): `node tools/test-real-backend.mjs` (`--list` shows the cases without network).

