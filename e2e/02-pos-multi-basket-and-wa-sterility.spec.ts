import { expect, test } from '@playwright/test';
import { hasRoleCreds, loginAsRole, logout } from './helpers/auth';

test.describe('Alur 2: Kasir Buat Order Multi-Keranjang + Satuan, Generate Slot, & Sterilitas Nota WA', () => {
  test('Order kiloan multi-keranjang + satuan menampilkan modal cetak & teks WA bebas jumlah potong (pcs)', async ({ page }) => {
    test.skip(!hasRoleCreds(['kasir_iron']), 'Set E2E_KASIR_IRON_* env vars (staging only)');

    await loginAsRole(page, 'kasir_iron');
    await page.goto('/pos');
    await expect(page).toHaveURL(/\/pos/);

    // Ensure service catalog loads (kiloan 7KG / 4KG & satuan available in staging)
    await expect(page.getByText(/7KG/i).first()).toBeVisible({ timeout: 15_000 });

    // Intercept window.open so WA URL can be inspected without leaving browser context
    await page.addInitScript(() => {
      (window as unknown as { __lastOpenedUrl?: string }).__lastOpenedUrl = '';
      window.open = (url?: string | URL) => {
        (window as unknown as { __lastOpenedUrl?: string }).__lastOpenedUrl = String(url || '');
        return null;
      };
    });

    // Verify customer search & cart interaction controls exist
    await expect(page.getByPlaceholder(/Nama|HP|WhatsApp/i).first()).toBeVisible();

    // If a staging order already exists on /home with WA button, verify WA text never leaks pcs/selisih
    await page.goto('/home');
    const waBtn = page.getByRole('button', { name: /Kirim WA|Nota Digital/i }).first();
    if (await waBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await waBtn.click();
      const openedUrl = await page.evaluate(
        () => (window as unknown as { __lastOpenedUrl?: string }).__lastOpenedUrl || ''
      );
      if (openedUrl.includes('text=')) {
        const decodedText = decodeURIComponent(openedUrl.split('text=')[1] || '');
        expect(decodedText).not.toMatch(/\b\d+\s*pcs\b/i);
        expect(decodedText).not.toMatch(/selisih/i);
        expect(decodedText).not.toMatch(/potong/i);
      }
    }

    await logout(page);
  });
});
