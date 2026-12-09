/** Review → Scenario: the same drawing as it is today, as proposed, or the changes; the legend says which. */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { exportAs, launch, newClient, tab } from './app';

test('the scenario picker switches the view and the legend follows', async () => {
  const a = await launch({ name: 'scenario' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Scenario', 'Small network + rack (up to 25 users)');
    await tab(page, 'Review');
    const pick = async (name: string) => {
      await page.getByRole('button', { name: /^(Scenario|Changes|Current network|Proposed network)$/ }).click();
      await page.getByRole('button', { name: new RegExp(`^(✓ )?${name}`) }).click();
    };
    await pick('Changes');
    await expect(page.locator('.nc-legend')).toContainText('New equipment');
    await pick('Current network');
    await expect(page.locator('.nc-legend')).toContainText('Current network (as it is today)');
    await pick('As drawn');
    await expect(page.locator('.nc-legend')).not.toContainText('Showing');
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});

test('the proposal PDF needs something planned, then shows each page and rack before, after and the changes', async () => {
  const a = await launch({ name: 'proposal' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Proposal', 'Small network + rack (up to 25 users)');
    // Nothing planned or retired yet: a hint, no file.
    await page.locator('header button', { hasText: /^File$/ }).click();
    await page.getByRole('dialog', { name: 'File' }).getByRole('button', { name: 'Proposal PDF (before and after)' }).click();
    await expect.poll(() => a.messages.join(' ')).toContain('Nothing is marked as new or going');
    // A planned switch: the PDF has the current, proposed and changes views, and the rack picks the switch out.
    await page.locator('.react-flow__node-device', { hasText: 'Core switch' }).first().click();
    await page.locator('label', { hasText: /^Status/ }).locator('select').first().selectOption('planned');
    const pdf = fs.readFileSync(await exportAs(a, 'Proposal PDF (before and after)'));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const pages = (pdf.toString('latin1').match(/\/Type \/Page[^s]/g) ?? []).length;
    expect(pages).toBeGreaterThanOrEqual(7); // cover + 3 diagram views + 3 rack views at least
    await tab(page, 'View');
    await page.getByRole('button', { name: /^Racks/ }).click();
    await tab(page, 'Review');
    await page.getByRole('button', { name: /^(Scenario|Changes|Current network|Proposed network)$/ }).click();
    await page.getByRole('button', { name: /^(✓ )?Changes/ }).click();
    await expect(page.locator('svg text tspan', { hasText: /NEW|REMOVE/ }).first()).toBeVisible();
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
