# ARCHITECTURE.md — Konstitusi & Peta Sistem Laundry Pro 88 POS

> **Dokumen Resmi Arsitektur** — Wajib dibaca oleh setiap engineer dan agen AI sebelum mengubah kode atau database.
> **Status Produksi:** LIVE di Vercel (`https://laundry-pro-88-pos.vercel.app`) & Supabase Cloud (`skehgutsvcfriqyqdudl`).
> **Cabang Produksi:** Pekayon (`PKY`), Caman (`CMN`), Patriot (`PTR`), dan Setia Mekar (`STM` — diarsipkan).

---

## 1. Tech Stack & Runtime Aktual

| Lapisan | Teknologi Aktual | Catatan Penting |
| :--- | :--- | :--- |
| **Frontend** | Vite 5 + React 18 + TypeScript 5.5 + React Router v6 | SPA client-rendered dengan prerender statis `/login` & `/install`. **Bukan** Next.js App Router — jangan gunakan import `next/*` atau Server Components. |
| **UI & Styling** | Tailwind CSS 3 + shadcn/ui (Radix) + Lucide Icons | Tablet-first (`min-h-[44px/48px]` touch target), Bahasa Indonesia lugas. |
| **State & Data** | `@tanstack/react-query` v5 + `AuthContext` + `StoreContext` | Realtime channel Supabase wajib cleanup saat ganti cabang/logout. |
| **Backend & Auth** | Supabase Postgres + Supabase Auth + RLS + RPC `SECURITY DEFINER` | `auth.users.id === public.users.id`. Zero password/session sensitif di `localStorage`. |
| **Export & Cetak** | `exceljs` (`.xlsx`), `jspdf` (PDF A5/A4), RawBT ESC/POS + Web BLE + `@media print` 58mm/80mm | Printer thermal disimpan per perangkat di `localStorage` (`ThermalPrinterContext`). |
| **Testing** | Vitest (`npm test`), TypeScript (`npx tsc --noEmit`), Vite Build (`npm run build`) | Target ditambah Playwright E2E (staging) & GitHub Actions CI pada Tahap 3. |

---

## 2. Peta 7 Modul Inti Terkunci (Zero-Regression Zones)

Seluruh modul berikut sudah **Go-Live** dengan data produksi nyata. Perubahan logika bisnis, rumus keuangan, atau format output pelanggan **dilarang** tanpa instruksi eksplisit Owner.

### Modul 1: POS Kasir, Pembayaran, & Tutup Shift
- **File Inti:** `src/pages/Index.tsx`, `src/components/kasir/KasirHomeView.tsx`, `src/components/kasir/CloseShiftModal.tsx`, `src/components/kasir/KasirExpenseModal.tsx`, `src/hooks/useDailyRevenueLedger.ts`, `src/utils/orderRouting.ts`, `src/utils/orderCancellationRefund.ts`, `src/utils/instantOrder.ts`.
- **Invarian Mutlak:**
  - Setiap operasi `orders`, `order_items`, `customers`, `payment_events`, `order_refunds`, `expenses`, `shift_closings` wajib membawa `store_id`.
  - Pendapatan harian & Tutup Shift menghitung **uang yang benar-benar diterima pada tanggal/shift hari ini** (`payment_events` minus `order_refunds`), bukan omzet order belum bayar.
  - Hanya pengeluaran bersumber `LACI_KASIR` dan kasbon jalur `CASH_DRAWER` yang memotong kas fisik laci. `PUSAT_TRANSFER`, `SHOPEE`, `FIXED_COST`, dan kasbon `HQ_TRANSFER` **tidak pernah** memotong laci kasir.
  - Pembatalan order otomatis menghitung refund dari `paid_amount` dan mencegah dobel potong.
  - Kasir tidak memiliki tombol `DELETE` transaksi.
  - Rute 83 layanan berbasis flag dinamis (`skip_washer`, `skip_iron`, `is_addon`, `skip_production`, `kasir_does_ironing`) dengan snapshot di `order_items` — **dilarang hardcode nama layanan**.

### Modul 2: Struk Thermal 58mm/80mm & Nota Digital WA
- **File Inti:** `src/utils/thermalEscPos.ts`, `src/contexts/ThermalPrinterContext.tsx`, `src/types/laundryPro88.ts` (`build*WAMessage`), `src/utils/whatsappMessages.test.ts`, `src/utils/estimatedSession.ts`.
- **Invarian Mutlak:**
  - **DILARANG** mencantumkan jumlah potong pakaian (`pcs`) maupun selisih potong pada **seluruh** pesan WhatsApp pelanggan (Order Masuk/Nota Digital, Sedang Disetrika, Siap Diambil di Rak, Reminder Overdue, Pengantaran).
  - Data header struk, alamat, nomor WA, jam buka/tutup, Instagram, dan Syarat & Ketentuan wajib dinamis dari `public.stores`.
  - Status kirim WA `Sedang Disetrika` disimpan di `orders.ironing_wa_sent_at` di Supabase (bukan `localStorage`).

### Modul 3: Antrean Produksi, Klaim Per Keranjang/Unit, & Rekap Jasa Owner
- **File Inti:** `src/pages/SetrikaWorkspacePage.tsx`, `src/components/setrika/SetrikaHomeView.tsx`, `src/components/production/ProductionQueueBoard.tsx`, `src/components/reports/OwnerProductionCommissionTab.tsx`, `src/components/reports/IroningProductivityReport.tsx`, `src/utils/ironingProductivity.ts`, `src/utils/productionUnitsHelpers.ts`.
- **Invarian Mutlak:**
  - 1 keranjang/unit = 1 baris di `public.production_work_units`, diklaim atomik via RPC (`claim_production_unit`, `complete_production_unit`, `assisted_complete_production_unit`, `reassign_production_unit`).
  - **Kerahasiaan Nominal Komisi:** Staf non-Owner (`Setrika`, `Kasir`, `Delivery`, `Manager`) **DILARANG** menerima/melihat kolom `commission_*`, `adjusted_commission_*`, maupun `normal_unit_price_snapshot` baik di query API/RPC maupun di UI. RPC `get_branch_production_work_units` secara sengaja memproyeksikan hanya kolom operasional non-rupiah.
  - Penyelesaian unit otomatis menyinkronkan status parent order & `ironing_productivity_logs`; pembatalan order otomatis mem-void unit & membersihkan log capaian.
  - Perhitungan jasa periode Owner berbasis `completed_at` (WIB) dengan prioritas `COALESCE(adjusted_commission_amount, commission_amount_snapshot, 0)`.

### Modul 4: Gudang Pusat & Distribusi Cabang
- **File Inti:** `src/pages/WarehousePage.tsx`, `src/components/warehouse/BranchIncomingShipmentsCard.tsx`, `src/utils/warehouseHelpers.ts`.
- **Invarian Mutlak:**
  - Pemotongan stok Gudang Pusat bersifat atomik via RPC (`warehouse_record_stock_out_v2`), pengembalian stok wajib lewat `warehouse_void_transaction` (zero hard delete), dengan audit terpisah di `warehouse_audit_logs`.
  - Pengiriman memisahkan target penerima (`target_role`, `target_user_id`) dan penerima aktual (`received_by_user_id`, `received_by_role`) yang dikonfirmasi lewat `confirm_warehouse_distribution`.
  - Staf cabang (`Kasir`, `Setrika`) hanya melihat card konfirmasi penerimaan cabang sendiri dan **tidak boleh** melihat tombol Edit/Void gudang.

### Modul 5: Kasbon Karyawan
- **File Inti:** `src/pages/KasbonPage.tsx`, `src/utils/kasbonHelpers.ts`.
- **Invarian Mutlak:**
  - Kasbon adalah **piutang karyawan**, terpisah total dari omzet harian dan OPEX/Laba Rugi (`monthly_pnl_overrides` & `IncomeStatementTab`).
  - Jalur pencairan `CASH_DRAWER` memotong laci kasir dan menegakkan cadangan minimal laci (`min_drawer_reserve`), sedangkan `HQ_TRANSFER` tidak menyentuh laci kasir.
  - Kasbon yang sudah terpotong di Slip Gaji `PAID` dikunci dengan `status = 'DEDUCTED'` dan `deducted_in_payroll_slip_id` agar tidak terpotong ulang di bulan berikutnya.

### Modul 6: Setoran Bank Custom, Rekonsiliasi QRIS, & Tutup Buku Bulanan
- **File Inti:** `src/pages/BankQrisReconciliationPage.tsx`, `src/components/reconciliation/MonthlyReconciliationTab.tsx`, `src/types/monthlyReconciliation.ts`, `src/utils/monthlyReconciliationHelpers.ts`.
- **Invarian Mutlak:**
  - Input Setoran Custom bebas centang shift, 1 tanggal pembukuan `deposit_date` (dapat dimundurkan untuk setor tgl 1 pagi), mendukung 1 atau multi-cabang dalam 1 struk ATM (`custom_bank_deposits` + `custom_bank_deposit_items`).
  - `created_at` dijaga immutable oleh trigger `trg_cbd_created_at_immutable` untuk deteksi badge **Tanggal Mundur** saat Owner/Buna mengecek mutasi m-Banking.
  - Bulan berstatus `CLOSED` di `monthly_reconciliations` secara otomatis menolak setoran mundur, review, maupun edit di level RPC.
  - **Tutup Buku & Rekonsiliasi QRIS 100% Khusus Owner** (UI + RLS + RPC). Manager hanya dapat menginput setoran & melihat riwayat cabang miliknya.

### Modul 7: Slip Gaji Bulanan (100% Khusus Owner)
- **File Inti:** `src/components/reports/OwnerPayrollTab.tsx`, `src/types/payroll.ts`, `src/utils/payrollHelpers.ts`, `src/utils/payrollPdfExport.ts`, `src/utils/payrollExcelExport.ts`.
- **Invarian Mutlak:**
  - 100% khusus `Owner` di seluruh lapisan (Route `/revenue-report`, tab UI, 4 tabel RLS `private.is_laundry_owner()`, dan 6 RPC `payroll_*`).
  - Refresh draft hanya menyegarkan baris `AUTO_*` yang belum di-override Owner pada slip berstatus `DRAFT`; slip `FINALIZED`/`PAID` dan baris `MANUAL` tidak pernah tertimpa.
  - Menandai slip `PAID` otomatis mengunci kasbon terkait (`DEDUCTED` + `deducted_in_payroll_slip_id`) dan pencatatan ke `expenses` bersifat eksplisit opt-in (idempoten via `recorded_expense_id`).

---

## 3. Peta Lengkap Database Supabase (39 Tabel, 74 Policy RLS, 83 RPC Public, 34 Helper Private)

**Status Keamanan:** `39 / 39` tabel di schema `public` memiliki **`ROW LEVEL SECURITY = ENABLED`**.

| Domain | Tabel (`public.*`) | Ringkasan Aturan RLS | RPC Utama (`public.*`) |
| :--- | :--- | :--- | :--- |
| **Identitas & Cabang** | `users`, `stores`, `manager_store_assignments`, `audit_logs` | `users`: scoped read (`can_view_colleague_user`), update Owner-only. `stores`: branch/Owner read, write Owner-only. `manager_store_assignments`: scoped read, write Owner-only. `audit_logs`: insert auth, **SELECT Owner-only**. | `owner_update_employee_access_v2`, `owner_set_manager_scope`, `get_user_stores_v2`, `get_my_assigned_store_status`, `create_store`, `update_store_settings_full`, `archive_store`, `reactivate_store`, `log_audit_event` |
| **Katalog Layanan** | `services`, `service_categories` | `services`: branch/Owner SELECT, Owner/Manager write (kolom `commission_*` dilindungi trigger Owner-only `guard_service_commission_owner_only`). `service_categories`: auth SELECT, write Owner-only. | `toggle_service_availability`, `owner_update_service_commission`, `set_store_order_form_config` |
| **Transaksi POS & Kasir** | `customers`, `orders`, `order_items`, `payment_events`, `order_refunds`, `shift_closings`, `branch_order_sequences`, `points`, `point_transactions` | Semua terisolasi per `store_id` via `private.can_access_store(store_id)` + enforcement `home_permissions` & `action_permissions`. **DELETE transaksi 100% Owner-only.** | `assign_order_code_before_insert`, `force_complete_order`, `bulk_force_complete_orders`, `record_receipt_reprint`, `get_receipt_data`, `award_points_for_synced_order` |
| **Produksi & Kinerja Setrika** | `production_work_units`, `ironing_productivity_logs` | `production_work_units`: **SELECT/ALL langsung 100% Owner-only** (non-Owner wajib lewat RPC tanpa kolom nominal Rp). `ironing_productivity_logs`: branch/Owner read/insert, DELETE Owner-only. | `get_branch_production_work_units`, `claim_production_unit`, `claim_all_order_units`, `complete_production_unit`, `assisted_complete_production_unit`, `reassign_production_unit`, `release_production_unit`, `owner_adjust_unit_commission`, `owner_recalculate_period_commissions`, `get_eligible_ironing_staff_for_stores` |
| **Gudang & Pengeluaran & P&L** | `master_items`, `warehouse_transactions`, `warehouse_audit_logs`, `expenses`, `fixed_expense_templates`, `monthly_pnl_overrides` | `master_items` & `warehouse_audit_logs`: Owner/Manager read, write sesuai RPC. `warehouse_transactions`: Owner/Manager + branch staff shipment SELECT. `fixed_expense_templates` & `monthly_pnl_overrides`: **100% Owner-only**. | `warehouse_create_master_item_v2`, `warehouse_update_master_item_v2`, `warehouse_import_master_items`, `warehouse_record_stock_in`, `warehouse_record_stock_out_v2`, `warehouse_record_adjustment`, `warehouse_edit_transaction_owner_v2`, `warehouse_void_transaction`, `confirm_warehouse_distribution`, `expense_void_transaction`, `generate_monthly_fixed_expenses`, `upsert_monthly_pnl_override`, `reset_monthly_pnl_override` |
| **Kasbon Karyawan** | `kasbon_settings`, `kasbon_requests`, `kasbon_void_returns`, `kasbon_audit_logs` | `kasbon_requests` & `kasbon_void_returns`: scoped per role/cabang via RPC. `kasbon_audit_logs`: **SELECT Owner-only**. `kasbon_settings`: auth SELECT, write Owner-only. | `kasbon_submit_request`, `kasbon_review_request`, `kasbon_disburse_request`, `kasbon_link_closed_shift`, `kasbon_mark_deducted`, `kasbon_void_request`, `kasbon_cancel_pending`, `kasbon_update_channel`, `kasbon_update_employee_cap`, `kasbon_update_payroll_period`, `kasbon_update_settings` |
| **Setoran Bank, QRIS, CRM & Tutup Buku** | `custom_bank_deposits`, `custom_bank_deposit_items`, `monthly_reconciliations`, *(legacy utuh: `bank_deposits`, `bank_deposit_shifts`, `qris_settlements`)*, `crm_settings`, `crm_followup_logs` | `custom_bank_deposits*`: Owner ALL, Manager SELECT cabang sendiri (input lewat RPC). `monthly_reconciliations`, `qris_settlements`, `crm_*`: **100% Owner-only**. Kasir/Setrika/Delivery **NOL akses**. | `custom_deposit_submit`, `custom_deposit_review`, `custom_deposit_owner_edit`, `monthly_reconciliation_live_summary`, `monthly_reconciliation_save`, `monthly_reconciliation_unlock`, *(legacy: `bank_deposit_*`, `qris_*`)* |
| **Slip Gaji Bulanan** | `employee_payroll_profiles`, `payroll_periods`, `payroll_slips`, `payroll_slip_items` | **100% Owner-only (`private.is_laundry_owner()`)** untuk seluruh operasi SELECT/INSERT/UPDATE/DELETE. | `payroll_upsert_employee_profile`, `payroll_generate_period_draft`, `payroll_save_slip_draft`, `payroll_set_slip_status`, `payroll_mark_slip_paid`, `payroll_get_slip_audit_details` |

**Helper Internal Penting (`private.*`):** `is_laundry_owner()`, `is_owner_or_manager()`, `can_access_store(uuid)`, `can_current_user_iron()`, `has_home_permission(text)`, `has_action_permission(text)`, `is_reconciliation_month_closed(uuid, date)`, `compute_branch_monthly_metrics(uuid, int, int)`.

**Storage Buckets:** `deposit-proofs` (struk ATM setoran bank, kompres ≤200KB), `kasbon-proofs` (bukti kasbon).

---

## 4. Matriks Role & Flag Izin

### A. 5 Role Utama (`public.users.app_role`)

| Kapabilitas / Modul | `owner` | `manager` | `kasir` | `setrika` | `delivery` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Cakupan Cabang | Semua Cabang (+ Arsip) | 1 / Multi / Semua Aktif (`all_branches` / `manager_store_assignments`) | 1 Cabang (`store_id`) | 1 Cabang (`store_id`) | 1 Cabang (`store_id`) |
| Beranda & POS Order (`/pos`, `/home`) | Penuh | Sesuai `home_permissions` | Sesuai `home_permissions` | Tidak | Tidak (Beranda Delivery) |
| Antrean Produksi / Setrika (`/setrika`) | Ya (Pantau & Kelola) | Hanya jika `can_iron = true` | Hanya jika `can_iron = true` | **Wajib Ya** | Hanya jika `can_iron = true` |
| Pengantaran & Serah Terima Delivery | Ya | Tidak | Tidak | Tidak | **Wajib Ya** |
| Konfirmasi Terima Distribusi Gudang Cabang | Ya | Ya (cabang sendiri) | Ya (cabang sendiri) | Ya (cabang sendiri) | Tidak |
| Gudang Pusat (Master, Stok, Edit/Void) | Penuh | Read & Distribusi (tanpa Edit/Void Owner) | Tidak | Tidak | Tidak |
| Kasbon Karyawan (`/kasbon`) | Penuh (Approve/Void/Setting) | Ajukan & Cairkan Laci | Ajukan & Cairkan Laci | Ajukan (pribadi) | Ajukan (pribadi) |
| Setoran Bank Custom (`/reconciliation`) | Input + Verifikasi + Edit | Input & Riwayat cabang sendiri | **Dilarang** | **Dilarang** | **Dilarang** |
| Tutup Buku Bulanan (Tunai & QRIS) | **100% Khusus Owner** | **Dilarang** | **Dilarang** | **Dilarang** | **Dilarang** |
| Laporan Keuangan Global, Laba Rugi, Analitik CRM | **100% Khusus Owner** | **Dilarang** | **Dilarang** | **Dilarang** | **Dilarang** |
| Rekap Komisi Produksi (Rp) & Adjust Jasa | **100% Khusus Owner** | **Dilarang** | **Dilarang** | **Dilarang** | **Dilarang** |
| Slip Gaji Bulanan (`/revenue-report` tab Slip Gaji) | **100% Khusus Owner** | **Dilarang** | **Dilarang** | **Dilarang** | **Dilarang** |
| Manajemen Karyawan, Cabang, Audit Logs | **100% Khusus Owner** | **Dilarang** | **Dilarang** | **Dilarang** | **Dilarang** |

### B. Flag Izin Granular per Karyawan (`public.users`)
- **`can_iron` (BOOLEAN):** Flag rangkap setrika. Mengaktifkan akses & navigasi `/setrika` serta memunculkan staf pada daftar pelaksana/alihkan setrika tanpa menghapus menu role utamanya (`kasir`, `manager`, maupun `delivery`).
- **`all_branches` (BOOLEAN) + `manager_store_assignments`:** Cakupan multi-cabang khusus `manager` (bukan akses `owner`).
- **`home_permissions` (JSONB nullable — 10 saklar):** `show_daily_revenue`, `can_record_expense`, `can_close_shift`, `can_create_order`, `can_pickup_order`, `show_tab_washer_dryer`, `show_tab_ironing_queue`, `show_tab_ironing_progress`, `show_tab_ready_rack`, `show_tab_hold`. Nilai `null` memakai default aman sesuai role.
- **`action_permissions` (JSONB nullable — 15 kontrol):** `can_give_discount`, `max_discount_amount`, `max_discount_percent`, `can_edit_price`, `can_request_refund`, `can_cancel_order`, `can_refund_order`, `cancel_window_hours`, `max_expense_amount`, `can_view_full_phone`, `can_export_excel`, `order_history_days`, `can_reprint_receipt`, `can_change_rack`, `can_manage_service_availability`.

---

## 5. Temuan Audit Duplikasi Kode & Utang Arsitektur (Target Tahap 2)

Hasil inspeksi codebase menemukan **3 sumber utama regresi lintas role** yang akan dibereskan di Tahap 2:

1. **Header & Navigasi Terpecah di 5+ Lokasi Berbeda:**
   - `src/components/layout/AppLayout.tsx` (455 baris): mendefinisikan daftar menu manual untuk Owner & Manager, menampilkan header khusus *field role* hanya di halaman sekunder, dan menyembunyikan header sepenuhnya di `/home` untuk role lapangan.
   - `src/components/kasir/KasirHomeView.tsx`: menulis ulang header + tombol `Setrika`, `Status Layanan`, `Kasbon`, `Catat Pengeluaran`, `Tutup Shift`, `Printer`, `Logout`.
   - `src/components/setrika/SetrikaHomeView.tsx`: menulis ulang header + tombol `Kasbon`, `Segarkan`, `Logout`.
   - `src/components/delivery/DeliveryHomeView.tsx`: menulis ulang header terpisah — inilah penyebab insiden **YULI (`delivery + can_iron = true`)** sempat tidak melihat tombol `Setrika` (dan belum punya pintasan `Kasbon`).
   - Komponen legacy duplikat tidak terpakai: `src/components/layout/AppHeader.tsx` (423 baris) dan `src/components/layout/AppSidebar.tsx` (325 baris).

2. **Pengecekan Izin Tersebar Manual di 12+ File:**
   - `src/components/auth/OwnerRoute.tsx` hanya mendukung prop `allowManager` & `allowServiceAvailabilityToggle`, bukan berbasis kapabilitas terpusat.
   - Rute `/setrika` dicek manual di dalam `src/pages/SetrikaWorkspacePage.tsx`; rute `/kasbon`, `/expenses`, `/customers`, `/order-history`, `/pos` belum menggunakan guard kapabilitas seragam di `src/App.tsx`.
   - Tab-tab khusus Owner di `RevenueReportPage.tsx`, `BankQrisReconciliationPage.tsx`, `WarehousePage.tsx`, `OwnerPayrollTab.tsx`, dan `MonthlyReconciliationTab.tsx` masing-masing menulis ulang kondisi `isOwner` secara terpisah.

3. **Rencana Arsitektur Target (Tahap 2):**
   - **Single Source of Truth:** `src/lib/permissions.ts` mengekspor `evaluateUserPermissions(user)` (seluruh kapabilitas eksplisit) dan `getNavigationItems(user)` (seluruh item menu, grup, dan badge peran rangkap).
   - **Navigasi Satu Pintu:** `src/components/layout/AppHeader.tsx` (direfaktor menjadi komponen header terpadu yang membaca `getNavigationItems(user)`) dipakai bersama di `AppLayout`, `KasirHomeView`, `SetrikaHomeView`, dan `DeliveryHomeView`.
   - **Route Guard Terpusat:** `src/components/auth/RoleGuard.tsx` membaca kapabilitas dari `src/lib/permissions.ts` agar sinkron 100% antara menu dan proteksi URL.

---

## 6. Standar Mutlak Migrasi Database Jangka Panjang (20+ Tahun)

1. **Additive-Only:** Setiap migrasi di `supabase/migrations/` hanya boleh `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS` (nullable atau dengan `DEFAULT` aman), `CREATE INDEX IF NOT EXISTS`, dan `CREATE OR REPLACE FUNCTION`.
2. **Zero Destructive DDL:** Dilarang melakukan `DROP TABLE`, `DROP COLUMN`, `DROP POLICY`, atau mengubah tipe kolom yang sudah berisi data produksi tanpa rencana migrasi dua tahap yang disetujui tertulis oleh Owner.
3. **Mandatory Snapshotting:** Setiap transaksi finansial, produksi, gudang, dan payroll **wajib** menyimpan snapshot harga, tarif jasa, nama layanan, dan nama karyawan saat eksekusi agar perubahan data master di masa depan tidak merusak laporan historis.
4. **Immutable Audit Timestamps:** Kolom waktu pencatatan server (`created_at`, `completed_at`, `paid_at`) tidak boleh bisa dimanipulasi klien (lindungi dengan trigger bila relevan seperti `trg_cbd_created_at_immutable`).
5. **RLS & RPC Defense-in-Depth:** Setiap tabel baru wajib `ENABLE ROW LEVEL SECURITY` dengan policy `(SELECT private.is_laundry_owner())` atau `private.can_access_store(...)`. Seluruh operasi tulis lintas tabel wajib memakai RPC `SECURITY DEFINER SET search_path TO 'public', 'pg_temp'` dengan validasi role & cabang eksplisit di awal fungsi.
6. **Zero Hard Delete Data Transaksi:** Gunakan status `VOID` / `VOIDED` / `CANCELLED` / `is_active = false` + tabel audit log untuk setiap pembatalan atau koreksi.
