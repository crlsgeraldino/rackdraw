/** Search commands (Alt+Q / Ctrl+K): every ribbon and File command by name, run from the search box. */
import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { launch, newClient, newFile } from './app';

test('search finds commands on any tab and in File, and runs them', async () => {
  const a = await launch({ name: 'cmdsearch' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Search', 'Small network + rack (up to 25 users)');
    const box = page.getByRole('combobox', { name: 'Search commands' });
    const list = page.getByRole('listbox', { name: 'Commands' });

    // Ctrl+K: a checkbox on the View tab.
    await page.keyboard.press('Control+k');
    await expect(box).toBeFocused();
    await box.fill('pan zoom');
    const first = list.getByRole('option').first();
    await expect(first).toContainText('Pan & Zoom');
    await expect(first).toContainText('View › Show');
    await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
    await box.press('Enter');
    await expect(page.locator('.react-flow__minimap')).toBeVisible();
    await expect(page.locator('header [role=tab][aria-selected=true]')).toHaveText('View');
    await expect(list).toHaveCount(0);

    // Words anywhere in the label or tooltip; nothing found says so.
    await page.keyboard.press('Control+k');
    await box.fill('zzqx');
    await expect(list).toContainText('No command matches');
    await box.press('Escape');
    await expect(list).toHaveCount(0);

    // Alt+Q: a File page command (an export).
    const before = new Set(fs.readdirSync(a.files));
    await page.keyboard.press('Alt+q');
    await box.fill('word report');
    await expect(list.getByRole('option').first()).toContainText('Word report (.docx)');
    await expect(list.getByRole('option').first()).toContainText('File › Export');
    await box.press('Enter');
    expect(await newFile(a.files, before, 60_000)).toMatch(/\.docx$/);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
