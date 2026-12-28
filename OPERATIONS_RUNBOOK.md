# OPERATIONS_RUNBOOK.md — Panduan Operasional, Backup 20+ Tahun, Staging, & Pemulihan Darurat

> **Untuk Owner Laundry Pro 88 POS**
> Dokumen praktis ini menjaga data operasional tetap aman selama 20+ tahun, memastikan setiap pembaruan fitur bebas regresi, dan memberi prosedur darurat cepat jika terjadi kendala di produksi.

---

## 1. Setup Backup Database Otomatis (Mingguan + Manual)

Workflow [.github/workflows/db-backup.yml](.github/workflows/db-backup.yml) otomatis berjalan setiap **Senin pukul 02.00 WIB** (dan bisa dipicu manual kapan saja dari tab **GitHub → Actions → Scheduled Supabase Database Backup → Run workflow**).

Setiap arsip backup berisi **2 format** sekaligus:
- `.sql` (plain SQL standar PostgreSQL — dapat dibaca & dipulihkan di server PostgreSQL mana pun hingga 20+ tahun ke depan)
- `.dump` (custom binary format — untuk `pg_restore` cepat atau pemulihan selektif 1 tabel)
- `.sha256` (checksum integritas file)

### Langkah Konfigurasi Secrets di GitHub
Buka repositori GitHub → **Settings → Secrets and variables → Actions → New repository secret**, lalu tambahkan:

| Secret | Wajib? | Cara Mendapatkan / Mengisi |
| :--- | :---: | :--- |
| `SUPABASE_DB_URL` | **Wajib** | Buka Supabase Dashboard → **Connect → Direct connection / Session pooler (URI)**, salin URI `postgresql://postgres.[ref]:[PASSWORD]@...` |
| `BACKUP_ENCRYPTION_PASSPHRASE` | **Sangat Dianjurkan** | Buat kata sandi panjang (minimal 24 karakter) untuk enkripsi AES-256. **Simpan salinan sandi ini di Password Manager & catatan fisik aman Owner** (tanpa sandi ini file `.enc` tidak bisa dibuka!). |

### Penyimpanan Eksternal Terpisah (Anti Kehilangan Data — Pilih Minimal 1)

#### Opsi A: Cloudflare R2 (Rekomendasi — Gratis hingga 10 GB/bulan, Tanpa Biaya Egress)
1. Buat akun Cloudflare → buka **R2 Object Storage → Create bucket** (contoh nama: `laundry-pro-88-backups`).
2. Buka **Manage R2 API Tokens → Create API token** (izin `Object Read & Write` pada bucket tersebut).
3. Tambahkan 4 secrets berikut di GitHub Actions Secrets:
   - `R2_ENDPOINT_URL` (contoh: `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`)
   - `R2_BUCKET_NAME` (`laundry-pro-88-backups`)
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
4. Workflow otomatis mengirim setiap backup mingguan ke bucket R2 selain GitHub Artifacts (retensi 90 hari).

#### Opsi B: Google Drive Owner (via `rclone`)
1. Di komputer lokal, install `rclone` dan jalankan `rclone config` → buat remote baru bernama `gdrive` bertipe Google Drive → login akun Google Owner.
2. Encode file konfigurasi menjadi Base64 (PowerShell):
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:APPDATA\rclone\rclone.conf"))
   ```
3. Tambahkan 2 secrets di GitHub Actions Secrets:
   - `RCLONE_GDRIVE_CONFIG_BASE64` (hasil Base64 di atas)
   - `RCLONE_GDRIVE_DEST` (contoh: `gdrive:LaundryPro88_Backups`)

---

## 2. Setup Environment Staging (Supabase Staging + Branch `staging` + Vercel Preview)

Tujuan Staging: **semua fitur baru & tes E2E Playwright diuji pada database terpisah**, bukan pada data pelanggan/kasir asli.

### Langkah 1: Buat Project Supabase Staging
1. Buka Supabase Dashboard → **New Project** → beri nama `laundry-pro-88-staging` (region Singapore).
2. Hubungkan CLI atau jalankan seluruh file di folder `supabase/migrations/` secara berurutan ke project Staging (atau gunakan backup terbaru untuk mengkloning struktur + data uji).
3. Buat 6 akun uji Staging sesuai template `.env.e2e.example` (`owner`, `manager`, `kasir + can_iron`, `delivery + can_iron`, `setrika A`, `setrika B`).

### Langkah 2: Buat Branch `staging` di GitHub & Vercel Preview
1. Buat branch `staging` dari branch produksi `laundry-pro-88-prod`:
   ```bash
   git checkout laundry-pro-88-prod
   git checkout -b staging
   git push laundrypro88 staging
   ```
2. Di **Vercel Dashboard → Project `laundry-pro-88-pos` → Settings → Environment Variables**:
   - Pastikan environment **Production** tetap memakai `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` milik proyek produksi (`skehgutsvcfriqyqdudl`).
   - Tambahkan environment **Preview** (khusus branch `staging`) menggunakan `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` milik proyek **Staging**.
3. Setiap kali push ke branch `staging`, Vercel otomatis menerbitkan **Preview URL** khusus staging yang aman diuji Owner & tim.

---

## 3. Urutan Aman Merilis Fitur Baru ke Produksi

Ikuti urutan 5 langkah ini untuk **zero regression**:

1. **Kerjakan di Branch Terpisah:** Buat branch baru dari produksi (`feat/...`, `fix/...`, atau `refactor/...`). Jangan pernah mengedit langsung di branch produksi.
2. **Konfirmasi & Migrasi Additive-Only:** Jika ada perubahan database, review skrip SQL lengkap (pastikan 0 `DROP`, 0 hard delete, RLS aktif) lalu jalankan **dulu di Supabase Staging**.
3. **Buka Pull Request & Pastikan CI Hijau:** GitHub Actions (`.github/workflows/ci.yml`) otomatis mengecek `npx tsc --noEmit`, ESLint, seluruh `npm test` (termasuk matriks izin `src/lib/permissions.test.ts`), dan `npm run build`.
4. **Uji di Staging / Preview URL:** Uji fitur baru + jalankan Playwright E2E staging (`npm run test:e2e` dengan `.env.e2e` staging).
5. **Merge & Deploy Produksi:** Setelah Owner memberi persetujuan eksplisit:
   - Jalankan backup manual terlebih dahulu (`Actions → Scheduled Supabase Database Backup → Run workflow` dengan label `pre-release`).
   - Terapkan migrasi SQL (bila ada) ke Supabase Produksi.
   - Merge PR ke branch produksi (`laundry-pro-88-prod`) dan pastikan deployment Vercel berstatus **`READY`**.

---

## 4. Prosedur Darurat (Rollback & Restore Database)

### A. Rollback Cepat Aplikasi di Vercel (< 30 Detik)
Jika setelah rilis baru ditemukan bug tampilan atau error frontend di produksi:
1. Buka **Vercel Dashboard → Project `laundry-pro-88-pos` → Deployments**.
2. Cari deployment **`READY`** terakhir sebelum rilis bermasalah (ditandai *Rollback Candidate*).
3. Klik menu tiga titik (`...`) → **Instant Rollback** → konfirmasi.
4. Situs `https://laundry-pro-88-pos.vercel.app` langsung kembali ke versi stabil sebelumnya dalam hitungan detik tanpa memengaruhi data database.

### B. Dekripsi & Restore Backup Database PostgreSQL
> **PENTING:** Selalu uji hasil restore pada **Supabase Staging** terlebih dahulu sebelum menimpa database produksi!

1. Unduh file arsip `.tar.gz.enc` (atau `.tar.gz`) beserta file `.sha256` dari Cloudflare R2 / Google Drive / GitHub Actions Artifacts.
2. Verifikasi integritas file:
   ```bash
   sha256sum -c laundrypro88_weekly_YYYYMMDD_HHMMSS_WIB.tar.gz.enc.sha256
   ```
3. Dekripsi file (masukkan `BACKUP_ENCRYPTION_PASSPHRASE` Owner):
   ```bash
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
     -in laundrypro88_weekly_YYYYMMDD_HHMMSS_WIB.tar.gz.enc \
     -out restore.tar.gz
   tar -xzf restore.tar.gz
   ```
4. Restore ke database target (contoh: restore 1 tabel spesifik menggunakan `.dump`, atau seluruh schema `public`):
   ```bash
   # Contoh restore 1 tabel tertentu ke Staging untuk pengecekan:
   pg_restore --dbname="$STAGING_DB_URL" \
     --no-owner --no-privileges \
     --table=orders \
     laundrypro88_weekly_YYYYMMDD_HHMMSS_WIB.dump

   # Atau restore penuh via SQL (hanya pada database kosong / staging):
   psql "$STAGING_DB_URL" -f laundrypro88_weekly_YYYYMMDD_HHMMSS_WIB.sql
   ```
5. Setelah data terverifikasi utuh di Staging, barulah lakukan sinkronisasi atau pemulihan terkontrol ke produksi.
