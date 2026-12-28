---
trigger: always_on
description: Konstitusi permanen Laundry Pro 88 POS — wajib dipatuhi pada setiap sesi pengembangan.
---

# Aturan Wajib Workspace: Laundry Pro 88 POS

1. **Wajib Baca `ARCHITECTURE.md` Dulu:** Sebelum menulis kode atau SQL, baca `ARCHITECTURE.md` untuk memahami peta 7 modul inti terkunci, 39 tabel RLS Supabase, dan matriks role/izin. Stack aktual adalah Vite + React + React Router v6 + TypeScript + Tailwind + Supabase (bukan Next.js).
2. **Satu Pintu Izin & Navigasi:** Dilarang membuat header/tombol navigasi manual terpisah per role. Gunakan `src/lib/permissions.ts` (`evaluateUserPermissions`, `getNavigationItems`), `AppHeader`, dan `RoleGuard` terpusat agar kombinasi izin rangkap (`can_iron`, `home_permissions`, `action_permissions`) selalu sinkron.
3. **Kerahasiaan Data Owner:** Dilarang keras mengirim/menampilkan angka komisi produksi (Rp), Slip Gaji (`payroll_*`), Tutup Buku/QRIS (`monthly_reconciliations`), Laba Rugi, atau Analitik CRM ke akun non-Owner (`Manager`, `Kasir`, `Setrika`, `Delivery`) di level query/RPC maupun UI.
4. **Sterilitas Pesan WA Pelanggan:** Dilarang menampilkan jumlah potong (`pcs`) atau selisih potong pada pesan WhatsApp pelanggan mana pun.
5. **Migrasi Additive-Only & Zero Breaking:** Dilarang `DROP TABLE/COLUMN/POLICY`, dilarang hard delete data transaksi, dan dilarang menjalankan ulang script seed/reset di produksi. Wajib RLS aktif di semua tabel dan snapshot harga/komisi di transaksi.
6. **Konfirmasi & Quality Gate Wajib:** Sebelum mengubah kode atau menjalankan migrasi, tampilkan daftar file & skrip SQL lengkap (termasuk audit `DROP`/`DELETE`) untuk persetujuan Owner. Dilarang push ke branch produksi atau deploy tanpa persetujuan eksplisit Owner. Wajib lulus `npx tsc --noEmit`, `npm test`, dan `npm run build`.
