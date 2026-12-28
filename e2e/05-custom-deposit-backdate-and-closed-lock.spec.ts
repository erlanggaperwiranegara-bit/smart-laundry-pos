import { expect, test } from '@playwright/test';
import { hasRoleCreds, loginAsRole, logout } from './helpers/auth';

test.describe('Alur 5: Setoran Custom Tanggal Mundur & Pengaman Kunci Tutup Buku (CLOSED)', () => {
  test('Form Setoran Custom mendukung tanggal mundur (badge Tanggal Mundur) dan menolak bulan CLOSED', async ({ page }) => {
    test.skip(!hasRoleCreds(['manager']), 'Set E2E_MANAGER_* env vars (staging only)');

    await loginAsRole(page, 'manager');
    await page.goto('/reconciliation');
    await expect(page).toHaveURL(/\/reconciliation/);

    // Verify helper text for 1st-of-month backdating is shown
    await expect(
      page.getByText(/Jika setor pagi tgl 1 untuk omzet bulan lalu/i)
    ).toBeVisible();

    // Set a past date to confirm "Tanggal Mundur terdeteksi" warning appears
    const dateInput = page.locator('input[type="date"]').first();
    await dateInput.fill('2025-01-31');
    await expect(page.getByText(/Tanggal Mundur terdeteksi/i)).toBeVisible();

    // If E2E_CLOSED_MONTH_DATE is provided in staging, assert server rejects deposit with CLOSED message
    const closedDate = process.env.E2E_CLOSED_MONTH_DATE;
    if (closedDate) {
      await dateInput.fill(closedDate);
      const firstBranchInput = page.locator('input[type="number"]').first();
      await firstBranchInput.fill('50000');
      await page.getByRole('button', { name: /Kirim Setoran Bank/i }).click();
      await expect(page.getByText(/Pembukuan bulan tersebut sudah dikunci Owner/i)).toBeVisible({
        timeout: 12_000,
      });
    }

    await logout(page);
  });
});
