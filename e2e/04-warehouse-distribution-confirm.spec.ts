import { expect, test } from '@playwright/test';
import { hasRoleCreds, loginAsRole, logout } from './helpers/auth';

test.describe('Alur 4: Distribusi Gudang Pusat -> Konfirmasi Cabang (RECEIVED) & Tanpa Edit/Void di Staf Cabang', () => {
  test('Kasir/Setrika cabang tidak bisa buka /warehouse dan tidak melihat tombol Edit/Void Gudang', async ({ page }) => {
    test.skip(!hasRoleCreds(['kasir_iron', 'setrika_a']), 'Set E2E_KASIR_IRON_* & E2E_SETRIKA_A_* env vars (staging only)');

    await loginAsRole(page, 'kasir_iron');
    // Direct URL access to /warehouse must be blocked
    await page.goto('/warehouse');
    await expect(page).toHaveURL(/\/home/);

    // On /home, if incoming shipment card is visible, only "Konfirmasi Terima" is shown — NEVER Edit/Void
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toMatch(/Void Transaksi Gudang|Edit Transaksi Gudang/i);

    await logout(page);
  });

  test('Manager dapat melihat Gudang & Distribusi namun tidak melihat tombol Void/Edit Owner', async ({ page }) => {
    test.skip(!hasRoleCreds(['manager']), 'Set E2E_MANAGER_* env vars (staging only)');

    await loginAsRole(page, 'manager');
    await page.goto('/warehouse');
    await expect(page).toHaveURL(/\/warehouse/);
    await expect(page.getByRole('button', { name: /Edit Owner|Void Transaksi/i })).toHaveCount(0);
    await logout(page);
  });
});
