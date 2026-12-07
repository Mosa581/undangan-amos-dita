# Privasi dan retensi data konfirmasi hadiah

Dokumen ini menjelaskan data apa yang disimpan backend Apps Script, siapa yang bisa mengaksesnya, dan cara menghapusnya. Tidak ada data yang dihapus otomatis.

## Data yang disimpan

- Sheet `Gifts`: nama pengirim, referensi tamu, metode (misalnya bri/bca), nominal (opsional), referensi transaksi (opsional), ID file bukti (opsional), status, waktu status, dan nama peninjau.
- Folder Drive privat `Gift proofs (private)`: gambar bukti transfer (opsional), nama file `<giftId>.<ext>`.
- Sheet `GiftAudit`: waktu, ID hadiah (UUID acak), perubahan status atau `proof`/`purged`, dan label admin. Tidak ada nama, nominal, atau referensi.

- Sheet `RSVP` (ucapan dan kehadiran): waktu, nama, kehadiran, jumlah tamu, ucapan, status moderasi, `Key` (hash nama, `k1:...`) dan `Owner` (hash rahasia browser, `o1:...`). Ucapan yang berstatus `approved` tampil publik di undangan bersama nama dan kehadiran. Retensi data RSVP belum ditetapkan pemilik; tidak ada penghapusan otomatis. Hapus manual lewat Sheet.

## Yang tidak pernah disimpan

PIN, OTP, kata sandi, dan nomor rekening lengkap. Kode hanya memuat 4 digit terakhir rekening.

## Siapa yang bisa mengakses

- Pemilik akun Google yang memiliki skrip, sheet, dan folder Drive.
- Admin yang memegang token admin (lewat `admin.html`).
- Bukti hanya bisa dilihat lewat aksi `gift_proof` sebagai data berumur pendek (60 detik), tanpa tautan Drive. Folder dan file tidak pernah dibagikan oleh kode.

## Usulan retensi (KEPUTUSAN PEMILIK)

Bukti transfer (file gambar saja) dihapus N hari setelah status menjadi Verified atau Rejected. Usulan awal: 90 hari. Atur dengan Script Property `GIFT_PROOF_RETENTION_DAYS` (bilangan bulat 1 sampai 3650; kosong atau tidak valid berarti 90). **Periode final belum ditetapkan; pemilik harus memutuskannya.**

Hanya file bukti yang dibuang ke Trash Drive dan sel `ProofFileId` dikosongkan. Baris di sheet tidak dihapus, dan satu baris audit ditambahkan. **Data lain pada baris itu tetap ada setelah purge**: nama pengirim, referensi tamu, nominal, referensi transaksi, `ProofHash` (sidik jari gambar, dipakai untuk mendeteksi bukti ganda) dan nama peninjau. Jika pemilik ingin menghapus data pribadi sepenuhnya, hapus baris itu secara manual (lihat di bawah) setelah masa retensi. File di Trash Drive masih bisa dipulihkan sekitar 30 hari. Riwayat versi Google Sheet juga masih menyimpan salinan untuk sementara waktu.

## Menjalankan penghapusan bukti (`gift_purge`)

Selalu jalankan dry run dulu. Tanpa `dryRun` atau dengan `dryRun: true`, tidak ada yang berubah dan hanya jumlah yang memenuhi syarat dilaporkan. Hanya `dryRun: false` (boolean) yang menghapus. Maksimal 50 baris per panggilan; ulangi jika perlu.

```bash
# Dry run (aman, tidak mengubah apa pun)
curl -L -X POST "$TEST_URL" -H "Content-Type: text/plain" \
  --data "{\"action\":\"gift_purge\",\"token\":\"$ADMIN_TOKEN\",\"dryRun\":true}"

# Eksekusi setelah hasil dry run diperiksa
curl -L -X POST "$TEST_URL" -H "Content-Type: text/plain" \
  --data "{\"action\":\"gift_purge\",\"token\":\"$ADMIN_TOKEN\",\"dryRun\":false}"
```

`TEST_URL` adalah URL deployment uji Anda dan `ADMIN_TOKEN` diambil dari variabel lingkungan. Jangan menulis token sungguhan di berkas atau riwayat shell yang dibagikan. Jangan arahkan perintah ini ke deployment live tanpa persetujuan.

Syarat: ada bukti, status Verified atau Rejected (tidak pernah Pending), dan waktu status lebih lama dari periode retensi.

## Menghapus satu data dan buktinya secara manual

1. Buka folder Drive privat, hapus file bernama `<giftId>.<ext>`.
2. Kosongkan sel `ProofFileId` pada baris itu, atau hapus baris tersebut di Sheet (oleh pemilik).
3. Ingat: Trash Drive dan riwayat versi Sheet masih menyimpan salinan beberapa waktu. Kosongkan Trash jika perlu.

## Baris berstatus Pending

Tidak dihapus otomatis. Admin menetapkan Rejected atau Verified terlebih dahulu (lalu masuk hitungan retensi), atau pemilik menghapusnya secara manual seperti di atas.

## Trigger otomatis (opsional, nonaktif secara default)

Kode tidak memasang trigger. Jika pemilik ingin penghapusan terjadwal: di Apps Script buka Triggers, tambah trigger untuk fungsi `purgeExpiredProofs`, time-driven (misalnya harian). Fungsi ini menjalankan proses yang sama dengan `dryRun: false` dan label admin `trigger`. Tanpa trigger ini, tidak ada yang dihapus otomatis.
