import { defineConfig, devices } from '@playwright/test';

const PROD_APP_HOST = 'laundry-pro-88-pos.vercel.app';
const PROD_SUPABASE_REF = 'skehgutsvcfriqyqdudl';

const baseURL = process.env.E2E_BASE_URL || 'http://localhost:8080';
const supabaseUrl = process.env.E2E_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';

// Hard safety guard: NEVER allow E2E write suites to execute against live production
if (baseURL.includes(PROD_APP_HOST) || supabaseUrl.includes(PROD_SUPABASE_REF)) {
  throw new Error(
    `[SAFETY BLOCK] E2E test suite DILARANG berjalan ke target produksi (${PROD_APP_HOST} / ${PROD_SUPABASE_REF}). ` +
      `Gunakan environment Staging/Test via E2E_BASE_URL & E2E_SUPABASE_URL.`
  );
}

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 12_000,
  },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
  },
  projects: [
    {
      name: 'chromium-tablet-landscape',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
});
