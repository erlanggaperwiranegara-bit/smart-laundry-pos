---
description: Konstitusi permanen & aturan wajib pengembangan Laundry Pro 88 POS untuk semua agen AI dan engineer.
---

# AGENTS.md — Aturan Wajib Agen AI (Laundry Pro 88 POS)

Setiap agen AI yang bekerja pada repositori `smart-laundry-pos` (Laundry Pro 88 POS) **WAJIB** mematuhi seluruh aturan berikut tanpa pengecualian di setiap sesi pengembangan.

## 1. Wajib Baca Arsitektur Sebelum Menulis Kode
- Sebelum menyusun rencana, mengubah kode, atau membuat migrasi SQL, **wajib baca** `ARCHITECTURE.md` di root proyek.
- Ingat stack aktual proyek ini adalah **Vite + React 18 + React Router v6 + TypeScript + Tailwind CSS + Supabase + Vercel** (bukan Next.js App Router).

## 2. Navigasi & Izin Satu Pintu (Single Source of Truth)
- **DILARANG** membuat komponen header/navigasi terpisah atau tombol navigasi manual di masing-masing halaman role (`KasirHomeView`, `SetrikaHomeView`, `DeliveryHomeView`, dll.).
- Semua evaluasi hak akses dan menu **WAJIB** bersumber dari pusat izin terpusat (`src/lib/permissions.ts` setelah Tahap 2, dengan `src/utils/homePermissions.ts`) dan dirender melalui komponen navigasi bersama (`AppHeader` / `AppLayout`) serta proteksi halaman terpusat (`RoleGuard`).
- Setiap perubahan izin atau role baru wajib memperbarui unit test matriks izin untuk semua role & kombinasi izin rangkap (`Delivery + can_iron`, `Kasir + can_iron`, `Manager`, `Setrika`, `Owner`).

## 3. Kerahasiaan Data Keuangan, Komisi, & Gaji (Owner-Only)
- **DILARANG KERAS** mengirim, mengekspos, atau merender data komisi produksi (`commission_*`, `adjusted_commission_*`, `normal_unit_price_snapshot`), Slip Gaji (`payroll_*`, `employee_payroll_profiles`), Tutup Buku Bulanan & QRIS (`monthly_reconciliations`, `qris_settlements`), Laporan Laba Rugi (`monthly_pnl_overrides`), maupun Analitik CRM ke akun non-Owner (`Manager`, `Kasir`, `Setrika`, `Delivery`) baik di level query/RPC Supabase maupun di UI.
- Akses non-Owner terhadap `production_work_units` hanya boleh melalui RPC terproyeksi (`get_branch_production_work_units`) yang tidak mengembalikan angka rupiah/komisi.

## 4. Aturan Mutlak Nota Digital WA & Struk Thermal 58mm
- **DILARANG** menampilkan jumlah potong pakaian (`pcs`) maupun selisih potong pada pesan WhatsApp pelanggan mana pun (Order Masuk/Nota Digital, Sedang Disetrika, Siap Diambil di Rak, Reminder Overdue, Pengantaran).
- Data toko/cabang pada struk thermal 58mm/80mm dan WA wajib dinamis dari `public.stores` (tidak boleh hardcoded).

## 5. Aturan Mutlak Database & Migrasi (Zero Regression)
- Semua migrasi Supabase wajib **ADDITIVE ONLY** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`).
- **DILARANG** melakukan `DROP TABLE`, `DROP COLUMN`, `DROP POLICY`, atau menjalankan ulang script seed/reset pada database produksi.
- Setiap tabel baru wajib `ENABLE ROW LEVEL SECURITY` dan setiap RPC `SECURITY DEFINER` wajib menetapkan `SET search_path TO 'public', 'pg_temp'` serta memvalidasi role & akses cabang di sisi server.
- Setiap data transaksi/komisi/gaji/gudang wajib menyimpan **snapshot** nilai pada saat transaksi agar perubahan master tidak merusak laporan historis.

## 6. Protokol Perubahan, Verifikasi, & Rilis
- **STOP & KONFIRMASI** sebelum mengubah kode atau menjalankan migrasi SQL: tampilkan daftar file yang akan diubah/ditambahkan beserta skrip SQL, fungsi RPC, dan policy RLS lengkap (termasuk transparansi baris `DROP`/`DELETE` bila ada), lalu tunggu persetujuan Owner.
- Kerjakan perubahan besar pada branch terpisah; **DILARANG** `git push` ke branch produksi (`main` / `laundry-pro-88-prod`) atau deploy ke Vercel tanpa persetujuan eksplisit Owner.
- Sebelum merge/deploy, **WAJIB** lulus seluruh verifikasi:
  1. `npx tsc --noEmit` (0 error)
  2. `npm test` (seluruh unit test lulus 100%)
  3. `npm run build` (build & prerender sukses tanpa error)
