/*
 * Design → Backgrounds in the real app: every design draws on the page sheet, takes the theme's colour (and a picked
 * colour), and the PDF report is made with one. With E2E_SHOTS=1 screenshots are kept in test-results/backgrounds/.
 */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { exportAs, launch, newClient, tab } from './app';

const DESIGNS = ['Soft gradient', 'Header wash', 'Side stripe', 'Wave', 'Corners', 'Graph paper', 'Dot grid', 'Blueprint', 'Pinstripe', 'Network mesh'];
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join('test-results', 'backgrounds', `${name.replace(/[^a-z0-9]+/gi, '-')}.png`) });
};

test('every background design draws on the page, follows the theme, and the PDF is made with one', async () => {
  const a = await launch({ name: 'backgrounds' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Backgrounds', 'Small network + rack (up to 25 users)');
    const pane = page.locator('.react-flow__pane');
    const box = await pane.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(80); }
    }
    const sheet = page.locator('.nc-page-sheet');
    for (const name of DESIGNS) {
      await tab(page, 'Design');
      await page.getByRole('button', { name: 'Backgrounds', exact: true }).click();
      if (name === DESIGNS[0]) await shot(page, '0-gallery');
      await page.getByRole('button', { name: `Background: ${name}` }).click();
      await expect(sheet.locator('svg').first().locator('rect, line, polygon').first()).toBeAttached();
      await page.waitForTimeout(200);
      await shot(page, name);
    }

    // Wave, then a theme on every page: the design (a client-wide setting) takes the client theme's colour.
    // A theme applied to one page only recolours that page's shapes.
    await page.getByRole('button', { name: 'Backgrounds', exact: true }).click();
    await page.getByRole('button', { name: 'Background: Wave' }).click();
    const fill = () => sheet.locator('svg polygon').first().getAttribute('fill');
    const blue = await fill();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'All themes' }).click();
    await page.getByRole('button', { name: 'Forest on every page' }).click();
    await expect.poll(fill).not.toBe(blue);
    await shot(page, 'Wave-forest');
    // A picked colour, then Theme again.
    await page.getByRole('button', { name: 'Backgrounds', exact: true }).click();
    await page.getByRole('button', { name: 'Background colour #db2777' }).click();
    const pink = await fill();
    expect(pink).not.toBe(blue);
    await page.getByRole('button', { name: 'Theme', exact: true }).click();
    await expect.poll(fill).not.toBe(pink);
    await page.keyboard.press('Escape');

    const pdf = await exportAs(a, 'PDF report');
    expect(fs.readFileSync(pdf).subarray(0, 5).toString()).toBe('%PDF-');
    if (process.env.E2E_SHOTS) fs.copyFileSync(pdf, path.join('test-results', 'backgrounds', 'report.pdf'));

    // None removes it.
    await tab(page, 'Design');
    await page.getByRole('button', { name: 'Backgrounds', exact: true }).click();
    await page.getByRole('button', { name: 'Background: None' }).click();
    await expect(sheet.locator('svg polygon')).toHaveCount(0);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
