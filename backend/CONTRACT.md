# RSVP / Wishes API contract

> **NOT DEPLOYED.** `apps-script/Code.gs` implements this contract but has not been deployed or run on Google infrastructure. Only Node tests with mocked services exist (this includes the gift confirmation actions). The current live backend returns only `items`, `hasMore`, `nextBefore` (no `ok`, no `meta`); the frontend must feature-detect via `meta.features`.

## GET `?limit=N&before=CURSOR`

| Param | Meaning |
|---|---|
| `limit` | Integer, clamped to 1..50. Default 20. |
| `before` | Opaque cursor from a previous `nextBefore` (internally a sheet row number). Returns entries older than it. Omit for the newest. |

Response:

```json
{ "items": [{ "name": "", "attendance": "hadir", "guests": 2, "message": "", "createdAt": "ISO" }],
  "hasMore": true, "nextBefore": "17",
  "meta": { "version": "2.0.0", "features": ["upsert", "ragu", "moderation", "owner", "gift"] } }
```

Newest first. Rows with Status `hidden` (case-insensitive) are never returned. `nextBefore` is `null` when `hasMore` is false. The sheet is read backwards in blocks of at most 100 rows and only the public columns (never `Key` or `Owner`), so the cost follows the page size, not the total number of RSVPs.

## Error boundary (all endpoints)

`doGet` and `doPost` never return an HTML error page. Any unexpected failure (lock timeout, Google quota, Sheet/Drive error) is caught and answered as JSON with HTTP 200 (Apps Script cannot set another status):

| Situation | Response |
|---|---|
| Lock timeout, quota or rate limit from Google | `{ "ok": false, "error": "Server sedang sibuk. Coba lagi sebentar lagi." }` |
| Any other unexpected error | `{ "ok": false, "error": "Terjadi gangguan pada server. Silakan coba lagi nanti." }` |
| Unparseable body | `{ "ok": false, "error": "Permintaan tidak valid." }` |

For GET the failure body has no `items`, so clients must treat a response without an `items` array as an error (the invitation shows its "Coba lagi" state). Nothing is logged.

## POST (body is JSON sent as `text/plain`)

RSVP body (identical to the legacy body): `{ name, attendance, guests, message, website }`

| Field | Rule |
|---|---|
| name | trimmed, 2..80 chars |
| attendance | `hadir`, `tidak_hadir` or `ragu` |
| guests | integer 0..10; forced to 0 when `tidak_hadir` |
| message | trimmed, at most 500 chars; control characters other than line breaks and tabs are removed |
| owner | optional, `^[A-Za-z0-9_-]{16,64}$`, random secret kept in one browser (see Ownership). Malformed value: `Permintaan tidak valid.` The invitation sends it only when `meta.features` contains `owner`. |
| website | honeypot; if non-empty the server returns `{ok:true,updated:false}` and writes nothing |

Control characters in `name` are rejected (`Nama mengandung karakter yang tidak diperbolehkan.`).

Cells starting with `=`, `+`, `-`, `@`, or whitespace/tab/CR are prefixed with an apostrophe. Every API output (GET, `export`, `gift_list`) removes that apostrophe again (`plain_`), whether Sheets stored it as a literal character or consumed it, so clients always see the text as the guest typed it. Row lookups compare raw cell values and accept legacy keys stored with or without the apostrophe. This applies to every free-text cell (`Name`, `Message`, gift fields, reviewer). The `Key` column never holds free text (see Sheets).

A repeat RSVP with the same normalized name (lowercase, collapsed spaces) updates the existing row. Moderation status is kept.

### Ownership of a name (`owner`)

Without protection anyone could overwrite another guest's RSVP by typing the same name. A browser therefore generates a random secret once (localStorage `rsvp_owner`) and sends it as `owner`. The server stores only `o1:` + SHA-256 hash of it in the `Owner` column.

| Existing row | Request | Result |
|---|---|---|
| none | any | inserted; owner hash stored when `owner` was sent |
| has owner hash | same `owner` | updated (`updated:true`) |
| has owner hash | other `owner`, or none | `{ok:false,error:"Nama ini sudah tercatat dari perangkat lain atau browser lain (misalnya link dibuka dulu di WhatsApp, lalu pindah ke Chrome atau Safari). Untuk mengubah kehadiran, silakan hubungi mempelai. Jika Anda orang yang berbeda dengan nama yang sama, tambahkan pembeda pada nama, misalnya nama keluarga atau asal."}`, nothing changes |
| no owner (legacy row, or sent without `owner`) | any | updated as before; if `owner` was sent it is stored (first claim wins) |

The invitation also shows a short hint above the submit button when `owner` is advertised ("Kirim ulang dari browser yang sama..."). Limits: a guest who clears browser data, switches phone, or moves from the WhatsApp in-app browser to Chrome/Safari (separate storage) cannot change the RSVP and must use another name or ask the couple, who can empty the `Owner` cell of that row. Legacy rows without owner stay open to the first claimer. This is accountability against casual overwriting, not strong authentication; the secret is a bearer value.

Success: `{ "ok": true, "updated": false }` (`updated: true` when an existing row was changed).
Failure: `{ "ok": false, "error": "<Indonesian message>" }`.

Rate limits: 1 write per normalized name per 30 s; 30 writes per minute globally.

## Admin actions

Body `{ action, token, ... }`. Two kinds of token are accepted, both compared in constant time against every configured value:
- Named tokens: Script Property `ADMIN_TOKEN_HASHES`, a JSON object `{"<label>":"<sha256 web-safe base64 of the token>"}`. Labels are 1..30 chars of `A-Za-z0-9 ._-`. Create hashes with `tools/hash-admin-token.mjs` (token from env `ADMIN_TOKEN_PLAIN` or stdin, never argv). Tokens must be random with at least 32 characters; unsalted SHA-256 is acceptable only for such high-entropy tokens. Invalid JSON in the property is ignored (no named tokens), without error or log.
- Legacy: Script Property `ADMIN_TOKEN` (label `legacy`), for isolated testing only.

A wrong or missing token returns `{ok:false,error:"Akses ditolak."}` with no data. If neither property is set, admin is disabled.

Throttling replaces the old global lockout. A valid token is always accepted and never consults a failure counter, so other people's failures cannot lock out an administrator. Failures are counted per fingerprint of the presented token (first 16 chars of a SHA-256; the token itself is never stored or logged). The 3rd failure for the same fingerprint, and any later one, returns `{ok:false,error:"Terlalu banyak percobaan."}` and opens a backoff window of `min(5 * 2^(n-3), 300)` seconds; requests inside the window are rejected without evaluation. Counters expire after 600 s. In addition, once more than 30 failed requests occur in one minute, each further failure is delayed by 1 s (`Utilities.sleep`) and still returns the generic error. Apps Script exposes no reliable client IP, so an attacker rotating tokens is limited only by that global slowdown and by the 32+ character token entropy.

| action | extra fields | success response |
|---|---|---|
| `stats` | none | `{ok,total,hadir,tidak_hadir,ragu,guests,hidden}` (`guests` sums confirmed attendees) |
| `export` | none | `{ok,items:[{name,attendance,guests,message,createdAt,status,row}]}` |
| `moderate` | `row` (>=2), `status` (`hidden` or `approved`) | `{ok,row,status}` |

### Sheet `RSVP`

`Timestamp | Name | Attendance | Guests | Message | Status | Key | Owner`. `Key` is `k1:` + hash of the normalized name (lookups also accept a legacy raw normalized key, and rewrite it as hashed on the next update). `Owner` is described above. Older sheets with a shorter header row get the missing header cells added automatically. The tab is `RSVP`, or the tab named by Script Property `SHEET_NAME`; existing header names (for example Indonesian ones) are kept.

## Legacy vs new

| | Live (current) | New (this code) |
|---|---|---|
| GET shape | items, hasMore, nextBefore | same plus `meta` |
| `ragu` attendance | not known | accepted |
| Duplicate RSVP | not known | updates row, `updated:true`; protected by optional `owner` |
| Moderation | none | Status column, admin action |
| Gift confirmation | none | `gift_submit` + `gift_list`/`gift_status`/`gift_proof`, feature flag `gift` |

## Gift confirmation

Feature flag `gift` appears in `meta.features` unless Script Property `GIFT_ENABLED` is `false`. `doGet` never reads or returns gift data. Gift records are never public.

### Public: `gift_submit` (no token)

```json
{ "action": "gift_submit", "id": "idem-123456", "name": "Budi Contoh", "guest": "optional",
  "method": "bri", "amount": 500000, "reference": "TRX-01", "website": "",
  "proof": { "mime": "image/jpeg", "data": "<base64>" } }
```

| Field | Rule |
|---|---|
| id | required idempotency id, `^[A-Za-z0-9_-]{8,64}$` (client generates once per submission, reuses on retry) |
| name | required, 2..80 chars, no control characters |
| guest | optional, max 80 chars, no control characters |
| method | required, one of `bri`, `bca` (Script constant `GIFT_METHODS`, last 4 digits only) |
| amount | optional integer 1..999999999999 (number or digit string, no decimals) |
| reference | optional, max 60 chars of `A-Z a-z 0-9 space . _ / -` |
| website | honeypot; if non-empty returns `{ok:true,duplicate:false}` and writes nothing |
| proof | optional `{mime,data}`; base64 only; at most 400000 decoded bytes; JPEG, PNG or WebP verified by magic bytes; declared `mime` must match |

Success: `{ "ok": true, "duplicate": false }`. A repeat of the same `id` (idempotency key, any age), or a double submit within 8 s with the same name, method, amount, reference and proof, returns `{ "ok": true, "duplicate": true }` and writes nothing. Equal name + method + amount alone is NOT a duplicate: a legitimate repeat gift is stored. If a new row has the same transaction reference (per method) or the same proof image as an existing row, it is stored with Flag `possible_duplicate` and the guest still gets `duplicate:false`; nothing is rejected or revealed to the guest. No row data or ids are returned. Failure: `{ "ok": false, "error": "<Indonesian message>" }`. With `GIFT_ENABLED=false`: `{ok:false,error:"Fitur konfirmasi hadiah belum tersedia."}`.

Rate limits (checked after duplicate detection): 1 submission per normalized name per 30 s; 20 per minute globally (both via CacheService, best effort); 300 per UTC day, counted from the `Timestamp` column of the `Gifts` sheet itself because CacheService values live at most 6 hours. Rejections return an Indonesian error.

Atomicity: if the proof file was created but the row cannot be written, the file is moved to the Drive trash before the error is returned, so no orphan file stays behind. The guest can retry with the same `id`.

New rows always start as `Pending`. The server never marks a transfer as verified by itself.

### Admin (token required, same rules as above)

| action | extra fields | success response |
|---|---|---|
| `gift_list` | optional `limit` (1..500, default 200), `before` (cursor from `nextBefore`) | `{ok,admin,hasMore,nextBefore,items:[{id,name,guest,method,methodLabel,accountMasked,amount,reference,createdAt,status,statusAt,reviewer,hasProof,possibleDuplicate}]}` newest first. `admin` is the non-secret label of the caller. `possibleDuplicate` is true when another gift has the same transaction reference (per method) or the same proof image. Transaction keys, proof hashes and idempotency keys are never returned. `accountMasked` is four bullet characters, a space and the last 4 digits (for example "bullets 0503"). `amount` is a number or `null`. |
| `gift_status` | `id`, `status` (`Pending`, `Verified`, `Rejected`), `reviewer` (optional label, max 30 chars) | `{ok,id,status,reviewer,statusAt}` where `reviewer` is the label the server actually stored (server label for named tokens, sanitized client label for legacy) and `statusAt` is ISO time. Errors: `Status tidak valid.`, `Data tidak ditemukan.`, `Status sudah sama.` |
| `gift_proof` | `id` | `{ok,mime,data,expiresInSeconds:60}` with base64 image bytes. Never a URL or Drive file id. Error `Bukti tidak tersedia.` when the row has no proof. |
| `gift_purge` | `dryRun` (optional boolean, default `true`; only the boolean `false` deletes) | Dry run: `{ok,dryRun:true,retentionDays,eligible}` and nothing changes. Execution: `{ok,dryRun:false,retentionDays,purged,failed}`. |

`gift_purge` is admin-only. Eligible rows have a non-empty `ProofFileId`, status `Verified` or `Rejected` (never `Pending`) and `StatusAt` older than `GIFT_PROOF_RETENTION_DAYS` (default 90, a proposal the owners decide). Execution moves the proof file to the Drive trash (recoverable for about 30 days), clears only the `ProofFileId` cell, and appends one `GiftAudit` row `[timestamp, giftId, "proof", "purged", adminLabel]`. Sheet rows are never deleted. A file that cannot be trashed is skipped and counted in `failed`. At most 50 rows are processed per call. Nothing runs automatically; the optional global function `purgeExpiredProofs()` only runs if the owner installs a time-driven trigger. See `PRIVACY-RETENTION.md`.

For named tokens the server uses the token label as reviewer (the client `reviewer` field is ignored). For the legacy token `reviewer` is a self-declared label, not an identity. Every status change appends a row to the `GiftAudit` sheet.

### Sheets

`Gifts`: Id | Timestamp | Name | Guest | Method | Amount | Reference | ProofFileId | Status | StatusAt | Reviewer | NameKey | IdemKey | TxnKey | ProofHash | Flag

Existing sheets with the older 13-column header get the three missing header cells added automatically; old rows read as having empty TxnKey, ProofHash and Flag.
`GiftAudit`: Timestamp | GiftId | From | To | Reviewer (no names or amounts)

### Privacy rules

- Only the last 4 digits of each account exist in the code; full account numbers are never stored or returned.
- Proof images are saved in a private Drive folder (Script Property `GIFT_PROOF_FOLDER_ID`, or created once as "Gift proofs (private)"). The code never changes sharing on the folder or files. File names are the gift id plus extension.
- Name, amount, reference and tokens are never written to logs.
- Free-text cells starting with `=`, `+`, `-` or `@` get an apostrophe prefix.

## Backward compatibility
The legacy `ADMIN_TOKEN` and the legacy gift payload (the same fields, `id` already sent by the current frontend) are still accepted. Only the global admin lockout and the name+method+amount rejection were removed.
