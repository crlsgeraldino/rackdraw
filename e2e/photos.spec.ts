/** Site photos on a device: add, caption, see on hover, delete with undo, and print in the Word and PDF reports. */
import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { exportAs, launch, newClient } from './app';

test('a device keeps its site photos and the reports print them', async () => {
  const a = await launch({ name: 'photos' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Photos', 'Small network + rack (up to 25 users)');
    // A made-up "photo": a gradient with a label, drawn in the page.
    const png = Buffer.from((await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 800; c.height = 600;
      const g = c.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 800, 600);
      grad.addColorStop(0, '#345'); grad.addColorStop(1, '#9ab');
      g.fillStyle = grad; g.fillRect(0, 0, 800, 600);
      g.fillStyle = '#fff'; g.font = 'bold 60px sans-serif'; g.fillText('SN 4X2-118', 180, 320);
      return c.toDataURL('image/png');
    })).split(',')[1], 'base64');

    await page.locator('.react-flow__node-device', { hasText: 'Core switch' }).first().click();
    await page.getByRole('button', { name: /Photos$/ }).scrollIntoViewIfNeeded();
    await page.getByLabel('Add photos to Core switch').setInputFiles({ name: 'serial-plate.png', mimeType: 'image/png', buffer: png });
    const thumb = page.getByRole('button', { name: 'Photo 1: serial-plate' });
    await expect(thumb).toBeVisible();
    await expect(page.getByRole('button', { name: /Photos \(1\)$/ })).toBeVisible();

    await thumb.click();
    const viewer = page.getByRole('dialog', { name: 'Photos of Core switch' });
    // Keys in the viewer are its own: the device behind it doesn't move or get deleted.
    const sw = page.locator('.react-flow__node-device', { hasText: 'Core switch' }).first();
    const before = await sw.getAttribute('style');
    await viewer.getByRole('button', { name: 'Next photo' }).click({ force: true });
    for (const k of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'Delete', 'Backspace']) await page.keyboard.press(k);
    await expect(viewer).toBeVisible();
    await expect(sw).toHaveAttribute('style', before!);
    await viewer.getByPlaceholder(/What it shows/).fill('Serial plate, back of the switch');
    await viewer.getByPlaceholder(/What it shows/).press('Enter');
    await page.screenshot({ path: process.env.RD_SHOT ?? 'C:/Users/CARLOS~1/AppData/Local/Temp/claude/e3ae9da215294fb5/aed11c76-79e3-4973-b563-76d63a4102c8/scratchpad/photo-viewer.png' });
    await viewer.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('button', { name: 'Photo 1: Serial plate, back of the switch' })).toBeVisible();

    // The Word report has the photo (as JPEG) and its caption.
    const docx = fs.readFileSync(await exportAs(a, 'Word report (.docx)'));
    expect(docx.toString('latin1')).toMatch(/word\/media\/photo\d+\.jpg/);
    const pdf = fs.readFileSync(await exportAs(a, 'PDF report'));
    expect(pdf.includes('/Subtype /Image')).toBe(true);

    // Deleting asks first, and can be undone.
    await page.getByRole('button', { name: 'Photo 1: Serial plate, back of the switch' }).click();
    await page.getByRole('dialog', { name: 'Photos of Core switch' }).getByRole('button', { name: 'Delete photo' }).click();
    await expect(page.getByRole('button', { name: /^Photo 1/ })).toHaveCount(0);
    expect(a.messages.some((m) => m.includes('Delete this photo of Core switch'))).toBe(true);
    await page.keyboard.press('Control+z');
    await expect(page.getByRole('button', { name: 'Photo 1: Serial plate, back of the switch' })).toBeVisible();
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
