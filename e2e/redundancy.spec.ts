/** HA pairs / stacks are outlined on the diagram, and Design → Redundancy turns that off. */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('redundant pairs are outlined, and the outlines can be turned off', async () => {
  const a = await launch({ name: 'redundancy' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Redundancy', 'Large network (150+ users, campus)');
    const groups = page.locator('[data-nc-group]');
    await expect(groups.first()).toBeVisible({ timeout: 15_000 });
    const labels = await groups.evaluateAll((els) => els.map((e) => e.getAttribute('data-nc-group')));
    expect(labels).toContain('HA pair');
    await tab(page, 'Design');
    await page.getByLabel('Redundancy').uncheck();
    await expect(groups).toHaveCount(0);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
