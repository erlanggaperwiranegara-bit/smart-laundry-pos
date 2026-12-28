# Playwright E2E Test Suite (Staging / Test Environment Only)

> **PERINGATAN KERAS:** Suite ini **DILARANG** dijalankan terhadap database produksi (`skehgutsvcfriqyqdudl`) atau URL produksi (`laundry-pro-88-pos.vercel.app`). `playwright.config.ts` akan otomatis memblokir eksekusi jika mendeteksi target produksi.

## Cakupan 7 Skenario Kritis
1. `01-rbac-and-dual-roles.spec.ts` — Login semua role & role rangkap (`Delivery + can_iron`, `Kasir + can_iron`, `Manager`, `Owner`) + verifikasi menu & proteksi route.
2. `02-pos-multi-basket-and-wa-sterility.spec.ts` — POS multi-keranjang + satuan, slot produksi, cetak struk 58mm, dan sterilitas teks Nota WA (tanpa jumlah potong `pcs`/selisih).
3. `03-production-split-claim-and-zero-rupiah.spec.ts` — Split klaim 2 staf setrika & zero leakage nominal Rp komisi di layar staf.
4. `04-warehouse-distribution-confirm.spec.ts` — Distribusi Gudang Pusat → cabang konfirmasi `RECEIVED`, serta pastikan Kasir/Setrika/Manager tidak melihat Edit/Void Owner.
5. `05-custom-deposit-backdate-and-closed-lock.spec.ts` — Setoran Custom tanggal mundur + penolakan otomatis bulan `CLOSED`.
6. `06-owner-production-commission-adjust.spec.ts` — Laporan Produksi & Adjust Jasa Owner berbasis `completed_at`.
7. `07-owner-payroll-strict-isolation.spec.ts` — Slip Gaji Owner tertutup 100% bagi role non-Owner.

## Cara Menjalankan di Staging
```bash
# 1. Install browser Chromium (sekali saja)
npx playwright install chromium

# 2. Salin konfigurasi kredensial staging (JANGAN commit .env.e2e!)
cp .env.e2e.example .env.e2e

# 3. Jalankan seluruh E2E suite terhadap Staging URL
npm run test:e2e
```
