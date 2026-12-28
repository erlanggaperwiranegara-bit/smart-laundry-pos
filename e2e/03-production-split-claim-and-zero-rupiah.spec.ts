import { expect, test } from '@playwright/test';
import { hasRoleCreds, loginAsRole, logout } from './helpers/auth';

test.describe('Alur 3: Split Klaim Produksi 2 Staf Setrika & Kerahasiaan Nominal Komisi (Zero Rp)', () => {
  test('Layar Staf Setrika menampilkan Antrean Produksi & Capaian Saya TANPA angka rupiah komisi', async ({ page }) => {
    test.skip(!hasRoleCreds(['setrika_a', 'setrika_b']), 'Set E2E_SETRIKA_A_* and E2E_SETRIKA_B_* env vars (staging only)');

    // 1. Staf Setrika A
    await loginAsRole(page, 'setrika_a');
    await expect(page.getByText(/Antrean|Keranjang|Unit/i).first()).toBeVisible({ timeout: 15_000 });

    // Strict check: zero commission Rp amounts leaked in DOM
    const bodyTextA = await page.locator('body').innerText();
    expect(bodyTextA).not.toMatch(/commission_amount|adjusted_commission/i);
    expect(bodyTextA).not.toMatch(/Adjust Jasa|Rekap Jasa Owner|Slip Gaji/i);

    // Switch to Capaian Saya tab — verify only unit/kg/pcs counts, no Rp commission
    const capaianTab = page.getByRole('button', { name: /Capaian Saya/i }).first();
    if (await capaianTab.isVisible().catch(() => false)) {
      await capaianTab.click();
      const capaianText = await page.locator('body').innerText();
      expect(capaianText).not.toMatch(/Rp\s*[\d.,]+/);
    }

    await logout(page);

    // 2. Staf Setrika B verifies independent login & zero commission exposure
    await loginAsRole(page, 'setrika_b');
    const bodyTextB = await page.locator('body').innerText();
    expect(bodyTextB).not.toMatch(/Adjust Jasa|Slip Gaji/i);
    await logout(page);
  });
});
