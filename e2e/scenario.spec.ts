/** Review → Scenario: the same drawing as it is today, as proposed, or the changes; the legend says which. */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('the scenario picker switches the view and the legend follows', async () => {
  const a = await launch({ name: 'scenario' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Scenario', 'Small network + rack (up to 25 users)');
    await tab(page, 'Review');
    const pick = async (name: string) => {
      await page.getByRole('button', { name: /^(Scenario|Changes|Current network|Proposed network)$/ }).click();
      await page.getByRole('button', { name: new RegExp(`^(✓ )?${name}`) }).click();
    };
    await pick('Changes');
    await expect(page.locator('.nc-legend')).toContainText('New equipment');
    await pick('Current network');
    await expect(page.locator('.nc-legend')).toContainText('Current network (as it is today)');
    await pick('As drawn');
    await expect(page.locator('.nc-legend')).not.toContainText('Showing');
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
