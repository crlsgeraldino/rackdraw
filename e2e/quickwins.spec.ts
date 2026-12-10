/*
 * The 1.24 additions in the app: contacts and site access, renewals (and Check Diagram), a cable schedule from a
 * CSV, a camera's view on a floor plan, and a vertical PDU in a 2-post rack.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { chooseFile, launch, newClient, tab, tempDir } from './app';

test('contacts, renewals, a cable schedule, camera views and a 0U PDU', async () => {
  const a = await launch({ name: 'quickwins' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Quick wins', 'Basic office diagram (no rack)');

    // Contacts & site access.
    await tab(page, 'Data');
    await page.locator('header').getByRole('button', { name: 'Contacts' }).click();
    const contacts = page.getByRole('dialog', { name: 'Contacts and site access' });
    await contacts.getByRole('button', { name: '+ Contact' }).click();
    await contacts.getByLabel('Name', { exact: true }).fill('Jane Smith');
    await contacts.getByLabel('Phone').click();
    await contacts.getByLabel('Phone').fill('555-0100');
    await contacts.getByLabel('Keys / badge').click();
    await contacts.getByLabel('Keys / badge').fill('Server room key with the office manager');
    await contacts.getByLabel('Business hours').click();
    await page.keyboard.press('Escape');
    await expect(contacts).toBeHidden();
    await page.locator('header').getByRole('button', { name: 'Contacts' }).click();
    await expect(contacts.getByLabel('Name', { exact: true })).toHaveValue('Jane Smith');
    await expect(contacts.getByLabel('Keys / badge')).toHaveValue('Server room key with the office manager');
    await contacts.getByRole('button', { name: 'Close' }).click();

    // A renewal that lapsed shows in the Lifecycle dialog.
    await page.locator('header').getByRole('button', { name: 'Lifecycle' }).click();
    const life = page.getByRole('dialog', { name: 'Lifecycle, circuits and renewals' });
    await life.getByRole('tab', { name: /^Renewals/ }).click();
    await life.getByRole('button', { name: '+ Domain' }).click();
    await life.getByLabel('Name').fill('acme.com');
    await life.getByLabel('Expires').fill('2020-01-31');
    await life.getByLabel('Expires').press('Enter');
    await expect(life.getByText(/days ago/)).toBeVisible();
    await life.getByRole('button', { name: 'Close' }).click();

    // A cable schedule: one row that fits, one for a device the drawing doesn't have.
    const dir = tempDir('quickwins-csv');
    const csv = join(dir, 'cables.csv');
    const names = await page.locator('.react-flow__node-device').allInnerTexts();
    expect(names.length).toBeGreaterThan(1);
    writeFileSync(csv, 'From device,From port,To device,To port,Cable,Label\r\nNobody here,1,Also nobody,2,Cat6,X\r\n');
    await page.evaluate(() => { (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker = undefined; });
    await page.locator('header').getByRole('button', { name: 'Excel Data' }).click();
    await chooseFile(page, csv, () => page.getByRole('menuitem', { name: /Import cable schedule/ }).click());
    const imp = page.getByRole('dialog', { name: 'Import cable schedule' });
    await expect(imp.getByText('no device named "Nobody here"')).toBeVisible();
    await imp.getByText(/Add them/).click();
    await expect(imp.getByRole('button', { name: 'Add 1 cable' })).toBeEnabled();
    const before = await page.locator('.react-flow__edge').count();
    await imp.getByRole('button', { name: 'Add 1 cable' }).click();
    await expect(page.locator('.react-flow__edge')).toHaveCount(before + 1);

    // A camera on a floor plan shows its view.
    await tab(page, 'Insert');
    await page.locator('header').getByRole('button', { name: 'Floor Plan', exact: true }).first().click();
    await page.getByPlaceholder('Search shapes').fill('camera');
    const cam = page.locator('aside [draggable="true"]', { hasText: 'IP camera' }).first();
    await cam.dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 400, y: 300 } });
    await expect(page.locator('.nc-camera-views path')).toHaveCount(1);
    await page.getByRole('button', { name: 'Faces right' }).click();
    await tab(page, 'Design');
    await page.getByLabel('Camera views').uncheck();
    await expect(page.locator('.nc-camera-views path')).toHaveCount(0);

    // A 2-post rack with a vertical PDU in its side channel.
    await tab(page, 'View');
    await page.getByRole('button', { name: /^Racks/ }).click();
    await page.getByRole('button', { name: '+ Add rack' }).click();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByLabel('Type').selectOption('2-post');
    const vpdu = page.locator('aside [draggable="true"]', { hasText: 'Vertical PDU 0U' });
    const rear = page.locator('div.rounded.bg-white.p-2.shadow-sm').nth(1);
    await vpdu.dragTo(rear, { targetPosition: { x: 200, y: 120 } });
    await expect(page.getByText(/0U right/).first()).toBeVisible();
    await expect(rear.locator('text', { hasText: /relay rack, 2-post/ })).toHaveCount(1);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
