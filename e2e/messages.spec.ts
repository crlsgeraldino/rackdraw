/** RackDraw's own message and question boxes (instead of the browser's alert and confirm). */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('messages and questions are RackDraw dialogs: named buttons, Cancel keeps things, Esc closes', async () => {
  const a = await launch({ name: 'messages' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Messages', 'Small network + rack (up to 25 users)');
    // Answer by hand from here on.
    await page.evaluate(() => { (window as unknown as { __rdAutoAnswer: boolean }).__rdAutoAnswer = false; });

    // A message: OK closes it.
    await page.locator('header button', { hasText: /^File$/ }).click();
    await page.getByRole('dialog', { name: 'File' }).getByRole('button', { name: 'Proposal PDF (before and after)' }).click();
    const msg = page.getByRole('alertdialog');
    await expect(msg).toContainText('Nothing is marked as new or going');
    await msg.getByRole('button', { name: 'OK' }).click();
    await expect(msg).toHaveCount(0);

    // A question that deletes: the button says Delete; Cancel (and Esc) keep the rack.
    await tab(page, 'View');
    await page.getByRole('button', { name: /^Racks/ }).click();
    const del = page.getByRole('button', { name: 'Delete rack' });
    await del.click();
    const q = page.getByRole('alertdialog');
    await expect(q).toContainText('Delete rack "Rack A"?');
    await expect(q.getByRole('button', { name: 'Delete' })).toBeVisible();
    await q.getByRole('button', { name: 'Cancel' }).click();
    await expect(q).toHaveCount(0);
    await del.click();
    await page.keyboard.press('Escape');
    await expect(q).toHaveCount(0);
    await expect(page.getByText('Rack A').first()).toBeVisible();
    await del.click();
    await q.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('button', { name: 'Delete rack' })).toHaveCount(0);
    expect(a.messages, 'no browser dialogs').toEqual([]);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
