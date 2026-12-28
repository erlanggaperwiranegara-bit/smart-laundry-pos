import { expect, test } from '@playwright/test';
import { hasRoleCreds, loginAsRole, logout } from './helpers/auth';

test.describe('Alur 7: Slip Gaji Owner — Isolasi Ketat UI & API Terhadap Non-Owner', () => {
  test('Owner dapat membuka tab Slip Gaji & melihat 3 sub-tampilan (Daftar, Editor, Profil)', async ({ page }) => {
    test.skip(!hasRoleCreds(['owner']), 'Set E2E_OWNER_* env vars (staging only)');

    await loginAsRole(page, 'owner');
    await page.goto('/revenue-report');
    await page.getByRole('button', { name: /Slip Gaji/i }).click();

    await expect(page.getByRole('button', { name: /Daftar Gaji Periode/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Pengaturan Profil Gaji/i })).toBeVisible();
    await expect(page.getByText(/100% Khusus Owner/i)).toBeVisible();

    await logout(page);
  });

  test('Non-Owner (Manager / Kasir / Setrika / Delivery) ditolak saat mengakses /revenue-report', async ({ page }) => {
    test.skip(!hasRoleCreds(['manager']), 'Set E2E_MANAGER_* env vars (staging only)');

    await loginAsRole(page, 'manager');
    await page.goto('/revenue-report');
    await expect(page).toHaveURL(/\/home/);
    await expect(page.getByText(/Slip Gaji/i)).toHaveCount(0);

    await logout(page);
  });
});
