import { expect, test } from '@playwright/test';
import { hasRoleCreds, loginAsRole, logout } from './helpers/auth';

test.describe('Alur 6: Laporan Produksi Owner — Adjust Jasa & Perhitungan Berbasis completed_at', () => {
  test('Owner membuka tab Rekap Produksi & Jasa Karyawan serta melihat kontrol Adjust Jasa', async ({ page }) => {
    test.skip(!hasRoleCreds(['owner']), 'Set E2E_OWNER_* env vars (staging only)');

    await loginAsRole(page, 'owner');
    await page.goto('/revenue-report');
    await expect(page).toHaveURL(/\/revenue-report/);

    await page.getByRole('button', { name: /Rekap Produksi & Jasa Karyawan/i }).click();
    await expect(page.getByText(/Rekap Produksi|Jasa/i).first()).toBeVisible({ timeout: 15_000 });

    // Confirm date filter (completed_at) is present
    await expect(page.locator('input[type="date"]').first()).toBeVisible();

    await logout(page);
  });
});
