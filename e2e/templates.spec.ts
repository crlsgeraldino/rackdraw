/** File → New shows a picture of every template, and picking one by its picture starts that drawing. */
import { expect, test } from '@playwright/test';
import { dismissWelcome, launch } from './app';

test('the New client gallery shows template pictures', async () => {
  const a = await launch({ name: 'templates' });
  try {
    const { page } = a;
    await page.locator('header button', { hasText: /^File$/ }).click();
    await page.getByRole('dialog', { name: 'File' }).getByRole('button', { name: 'New client…' }).click();
    const d = page.getByRole('dialog', { name: 'New client' });
    await expect(d.getByRole('img', { name: /^Preview of / })).toHaveCount(8);
    await expect(d.getByRole('img', { name: 'Preview of Medium network (25–150 users)' }).locator('rect')).not.toHaveCount(0);
    await d.locator('#nc-client-name').fill('E2E Gallery');
    await d.getByRole('option', { name: 'Server rack' }).click();
    await expect(d.getByRole('option', { name: 'Server rack' })).toHaveAttribute('aria-selected', 'true');
    await page.screenshot({ path: process.env.RD_SHOT ?? 'C:/Users/CARLOS~1/AppData/Local/Temp/claude/e3ae9da215294fb5/aed11c76-79e3-4973-b563-76d63a4102c8/scratchpad/gallery.png' });
    await d.getByRole('button', { name: 'Create' }).click();
    await expect(d).toBeHidden();
    await dismissWelcome(page);
    await expect.poll(() => page.locator('.react-flow__node-device').count()).toBe(5);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
