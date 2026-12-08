/** Insert → Logical Network: a page that draws the client's networks from its data; its boxes can be moved and undone. */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('a Logical network page draws the networks and keeps where they are dragged', async () => {
  const a = await launch({ name: 'logical' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Logical', 'Small network + rack (up to 25 users)');
    // A small window (as on CI), where the legend sits over part of the drawing: drags must still reach it.
    await a.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(1024, 700); });
    await tab(page, 'Insert');
    await page.getByRole('button', { name: 'Logical Network' }).click();
    const nets = page.locator('.react-flow__node[data-id^="lv:net:"]');
    await expect(nets.first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.react-flow__node[data-id^="lv:dev:"]').first()).toBeVisible();
    // Drag a network box: it stays there; Ctrl+Z puts it back.
    const net = nets.first();
    const at = async () => (await net.boundingBox())!;
    const before = await at();
    await page.mouse.move(before.x + before.width / 2, before.y + 10);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 + 120, before.y + 70, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const after = await at();
    expect(Math.round(after.x - before.x)).toBeGreaterThan(40);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => Math.round((await at()).x - before.x)).toBeLessThan(5);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
