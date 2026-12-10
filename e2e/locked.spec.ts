/** Lock position: Select All + the Delete key leaves locked devices and the cables between them. */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('the Delete key keeps locked devices and the cables between them', async () => {
  const a = await launch({ name: 'locked' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Locked', 'Small network + rack (up to 25 users)');
    const edges = page.locator('.react-flow__edge');
    await expect(edges.first()).toBeAttached({ timeout: 15_000 });
    const cables = await edges.count();
    // Lock everything, then select all and press Delete.
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+a');
    await tab(page, 'Home');
    await page.locator('button[aria-label="Lock"]').first().click();
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);
    expect(await edges.count()).toBe(cables);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
