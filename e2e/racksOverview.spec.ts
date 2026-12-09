/** Data → Racks Overview: every rack with its space and load; clicking one opens it in the Racks view. */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('the racks overview lists every rack and opens one', async () => {
  const a = await launch({ name: 'racks-overview' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Racks', 'Medium network (25–150 users)');
    await tab(page, 'Data');
    await page.getByRole('button', { name: 'Racks Overview' }).click();
    const d = page.getByRole('dialog', { name: 'Racks overview' });
    const rows = d.locator('tbody tr');
    await expect(rows).toHaveCount(3); // MDF, IDF-1, IDF-2 (the ISP modems are in the MDF rack)
    await expect(d.getByRole('meter').first()).toBeVisible();
    await expect(d.locator('tfoot')).toContainText('All 3 racks');
    await page.screenshot({ path: process.env.RD_SHOT ?? 'C:/Users/CARLOS~1/AppData/Local/Temp/claude/e3ae9da215294fb5/aed11c76-79e3-4973-b563-76d63a4102c8/scratchpad/racks-overview.png' });
    // Sort by space, then open the first rack.
    await d.getByRole('button', { name: 'Space' }).click();
    const first = (await rows.first().getByRole('button').first().textContent())!.trim();
    await rows.first().getByRole('button', { name: first }).click();
    await expect(d).toBeHidden();
    await expect(page.getByRole('button', { name: /^Racks/ }).first()).toBeVisible();
    // The Racks view shows that rack: its name is in the rack's Name field.
    await expect.poll(() => page.evaluate((n) => [...document.querySelectorAll('input')].some((i) => i.value === n), first)).toBe(true);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
