import { expect, test } from '@playwright/test';
import { hasRoleCreds, loginAsRole, logout } from './helpers/auth';

test.describe('Alur 1: Login Semua Role & Role Rangkap (RBAC + Navigasi Satu Pintu)', () => {
  test('Delivery + can_iron melihat menu Setrika & Kasbon, dan ditolak di route Owner/Gudang/Setoran', async ({ page }) => {
    test.skip(!hasRoleCreds(['delivery_iron']), 'Set E2E_DELIVERY_IRON_* env vars (staging only)');

    await loginAsRole(page, 'delivery_iron');
    await expect(page.getByText(/Rangkap Setrika/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Setrika$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Kasbon$/i })).toBeVisible();

    // Verify /setrika accessible
    await page.getByRole('button', { name: /^Setrika$/i }).click();
    await expect(page).toHaveURL(/\/setrika/);
    await expect(page.getByRole('button', { name: /Kembali ke Beranda/i })).toBeVisible();

    // Forbidden routes must redirect back to /home
    for (const forbidden of ['/revenue-report', '/analytics', '/employees', '/warehouse', '/reconciliation', '/pos']) {
      await page.goto(forbidden);
      await expect(page).toHaveURL(/\/home/);
    }
    await logout(page);
  });

  test('Kasir + can_iron melihat menu Setrika & Kasbon, akses POS, dan ditolak di Gudang/Laporan Owner', async ({ page }) => {
    test.skip(!hasRoleCreds(['kasir_iron']), 'Set E2E_KASIR_IRON_* env vars (staging only)');

    await loginAsRole(page, 'kasir_iron');
    await expect(page.getByRole('button', { name: /^Setrika$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Kasbon$/i })).toBeVisible();

    await page.goto('/pos');
    await expect(page).toHaveURL(/\/pos/);

    for (const forbidden of ['/warehouse', '/revenue-report', '/analytics', '/employees', '/reconciliation']) {
      await page.goto(forbidden);
      await expect(page).toHaveURL(/\/home/);
    }
    await logout(page);
  });

  test('Manager akses operasional & Setoran Bank, namun ditolak di Laporan Owner, Analitik, Karyawan, & Slip Gaji', async ({ page }) => {
    test.skip(!hasRoleCreds(['manager']), 'Set E2E_MANAGER_* env vars (staging only)');

    await loginAsRole(page, 'manager');
    await page.goto('/reconciliation');
    await expect(page).toHaveURL(/\/reconciliation/);
    await expect(page.getByText(/Tutup Buku & Selisih Bulanan/i)).toHaveCount(0);

    for (const forbidden of ['/revenue-report', '/analytics', '/employees', '/stores', '/audit-logs']) {
      await page.goto(forbidden);
      await expect(page).toHaveURL(/\/home/);
    }
    await logout(page);
  });

  test('Owner akses penuh termasuk Laporan Owner, Slip Gaji, & Tutup Buku Bulanan', async ({ page }) => {
    test.skip(!hasRoleCreds(['owner']), 'Set E2E_OWNER_* env vars (staging only)');

    await loginAsRole(page, 'owner');
    await page.goto('/revenue-report');
    await expect(page).toHaveURL(/\/revenue-report/);
    await expect(page.getByRole('button', { name: /Slip Gaji/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Tutup Buku Tunai & QRIS/i })).toBeVisible();
    await logout(page);
  });
});
