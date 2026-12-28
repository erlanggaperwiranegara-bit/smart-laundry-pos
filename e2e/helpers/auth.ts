import { expect, type Page } from '@playwright/test';

export type E2ERoleKey =
  | 'owner'
  | 'manager'
  | 'kasir_iron'
  | 'delivery_iron'
  | 'setrika_a'
  | 'setrika_b';

interface RoleCreds {
  email?: string;
  password?: string;
}

export function getRoleCreds(role: E2ERoleKey): RoleCreds {
  const map: Record<E2ERoleKey, RoleCreds> = {
    owner: {
      email: process.env.E2E_OWNER_EMAIL,
      password: process.env.E2E_OWNER_PASSWORD,
    },
    manager: {
      email: process.env.E2E_MANAGER_EMAIL,
      password: process.env.E2E_MANAGER_PASSWORD,
    },
    kasir_iron: {
      email: process.env.E2E_KASIR_IRON_EMAIL,
      password: process.env.E2E_KASIR_IRON_PASSWORD,
    },
    delivery_iron: {
      email: process.env.E2E_DELIVERY_IRON_EMAIL,
      password: process.env.E2E_DELIVERY_IRON_PASSWORD,
    },
    setrika_a: {
      email: process.env.E2E_SETRIKA_A_EMAIL,
      password: process.env.E2E_SETRIKA_A_PASSWORD,
    },
    setrika_b: {
      email: process.env.E2E_SETRIKA_B_EMAIL,
      password: process.env.E2E_SETRIKA_B_PASSWORD,
    },
  };
  return map[role];
}

export function hasRoleCreds(roles: E2ERoleKey[]): boolean {
  return roles.every((r) => {
    const c = getRoleCreds(r);
    return Boolean(c.email && c.password);
  });
}

export async function loginAsRole(page: Page, role: E2ERoleKey): Promise<void> {
  const { email, password } = getRoleCreds(role);
  if (!email || !password) {
    throw new Error(`Missing staging credentials for E2E role "${role}". Check .env.e2e.example.`);
  }

  await page.goto('/login');
  await page.getByLabel(/email|username/i).first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: /masuk|login/i }).first().click();

  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 20_000 });
  await expect(page).toHaveURL(/\/home|\/setrika/);
}

export async function logout(page: Page): Promise<void> {
  const logoutBtn = page.getByRole('button', { name: /logout|keluar/i }).first();
  if (await logoutBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await logoutBtn.click();
    await page.waitForURL(/\/login/, { timeout: 15_000 });
  } else {
    await page.context().clearCookies();
    await page.goto('/login');
  }
}
