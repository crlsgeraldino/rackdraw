/*
 * 1.29.0, the quote: a device's rack picked in Shape Data (out and back in, one undo step each), its own price on the
 * quote, and Bill of Materials → Cable advice applied in one step.
 */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('rack picker, device price and cable advice', async () => {
  const a = await launch({ name: 'quote' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Quote', 'Small network + rack (up to 25 users)');

    // Shape Data → Rack: take the firewall out of its rack, then put it back.
    await page.locator('.react-flow__node-device', { hasText: /Firewall/ }).first().click();
    const rackSel = page.getByLabel('Rack', { exact: true });
    await expect(rackSel).toBeVisible();
    const rackId = await rackSel.inputValue();
    expect(rackId).not.toBe('');
    await expect(page.getByText(/^Mounted in/)).toBeVisible();
    await rackSel.selectOption('');
    await expect(page.getByText(/^Mounted in/)).toHaveCount(0);
    await rackSel.selectOption(rackId);
    await expect(page.getByText(/^Mounted in/)).toBeVisible();
    await expect(page.getByLabel('Unit (bottom)')).toBeVisible();

    // Shape Data → Quote: its own price makes its own line in the bill.
    const price = page.getByLabel('Unit price', { exact: true });
    await price.fill('1234');
    await price.press('Enter');
    await tab(page, 'Data');
    await page.locator('header').getByRole('button', { name: 'Bill of Materials' }).click();
    const d = page.getByRole('dialog', { name: 'Bill of materials' });
    await expect(d.getByText(/price set on the device/)).toBeVisible();
    // Cords and cable are listed with their jacket colour.
    await expect(d.getByText(/(cord|cable).*, (blue|yellow)/).first()).toBeVisible();

    // Cable advice: every recommendation applied at once.
    await d.getByRole('button', { name: /^Cable advice/ }).click();
    await expect(d.locator('tbody tr').first()).toBeVisible();
    const all = d.getByRole('button', { name: 'Apply all recommendations' });
    if (await all.isVisible()) {
      await all.click();
      await expect(all).toBeHidden();
    }
    await expect(d.getByText(/all match the advice/)).toBeVisible();
    // The client's colours: data cables orange from now on.
    await d.getByLabel(/^Colour: Data/).selectOption('orange');
    await expect(d.getByText('Orange').first()).toBeVisible();
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
