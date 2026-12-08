/** Data → Compliance: mark a network in scope and it shows on the Logical network page. */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('a network marked in scope gets its badge on the Logical network page', async () => {
  const a = await launch({ name: 'compliance' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Compliance', 'Medium network (25–150 users)');
    await tab(page, 'Data');
    await page.getByRole('button', { name: 'Compliance' }).click();
    const dlg = page.getByRole('dialog', { name: 'Compliance' });
    await dlg.getByLabel('Framework').selectOption('pci');
    const scope = dlg.getByLabel(/^Scope of VLAN/).first();
    await scope.selectOption('in');
    await dlg.getByRole('button', { name: 'Add a flow' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Close' }).click().catch(() => {});
    await tab(page, 'Insert');
    await page.getByRole('button', { name: 'Logical Network' }).click();
    await expect(page.locator('.nc-scope-badge', { hasText: 'IN SCOPE (CDE)' }).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.nc-legend')).toContainText('PCI DSS');
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
