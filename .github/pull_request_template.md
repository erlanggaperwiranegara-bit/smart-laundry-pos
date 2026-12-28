## Ringkasan Perubahan
- **Tujuan / Konteks:** <!-- Jelaskan fitur atau perbaikan yang dikerjakan -->
- **Branch Asal -> Target:** <!-- contoh: feat/nama-fitur -> staging / laundry-pro-88-prod -->

## Checklist Wajib Sebelum Merge ke Produksi (Konstitusi `ARCHITECTURE.md`)

### 1. Arsitektur & Navigasi Satu Pintu
- [ ] Sudah membaca `ARCHITECTURE.md` sebelum menulis kode.
- [ ] Tidak membuat header/tombol navigasi manual terpisah di halaman role (`KasirHomeView`, `SetrikaHomeView`, `DeliveryHomeView`); seluruh menu bersumber dari `src/lib/permissions.ts` dan `AppHeader`.
- [ ] Route baru/diubah sudah dilindungi `<RoleGuard>` terpusat.

### 2. Keamanan Data Owner & Kerahasiaan
- [ ] Tidak ada angka komisi produksi (Rp), Slip Gaji (`payroll_*`), Tutup Buku/QRIS (`monthly_reconciliations`), Laba Rugi, atau Analitik CRM yang terkirim ke akun non-Owner di level query/RPC maupun UI.
- [ ] Tidak ada jumlah potong pakaian (`pcs`) atau selisih potong pada pesan WhatsApp pelanggan mana pun.

### 3. Database & Migrasi (Centang "N/A" bila tanpa migrasi SQL)
- [ ] Migrasi 100% **ADDITIVE ONLY** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`) — nol `DROP TABLE/COLUMN/POLICY` & nol hard delete transaksi.
- [ ] Seluruh tabel baru mengaktifkan `ENABLE ROW LEVEL SECURITY` dengan policy ketat.
- [ ] Seluruh RPC `SECURITY DEFINER` menetapkan `SET search_path TO 'public', 'pg_temp'` serta memvalidasi role & cabang di server.
- [ ] Skrip migrasi sudah direview & disetujui eksplisit oleh Owner.

### 4. Verifikasi Otomatis & Staging
- [ ] `npx tsc --noEmit` lulus (0 error).
- [ ] `npm test` lulus 100% (termasuk matriks izin di `src/lib/permissions.test.ts` bila ada perubahan role/izin).
- [ ] `npm run build` lulus tanpa error.
- [ ] Sudah diuji pada environment **Staging / Preview URL** sebelum merge ke produksi.
