import { expect, test } from '@playwright/test';
import { launch } from './app';

test('first start: a welcome, not release notes; Start a client opens New client', async () => {
  const a = await launch({ name: 'firstrun', keepWelcome: true });
  try {
    const { page } = a;
    const w = page.getByRole('dialog', { name: 'Welcome to RackDraw' });
    await expect(w).toBeVisible();
    await expect(page.getByRole('dialog', { name: "What's new" })).toHaveCount(0);
    await w.getByRole('button', { name: /Start a client from a template/ }).click();
    await expect(w).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'New client' })).toBeVisible();
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});

test('a new template client opens with the whole drawing in view, at most 100%', async () => {
  const a = await launch({ name: 'fit' });
  try {
    const { page } = a;
    await page.locator('header button', { hasText: /^File$/ }).click();
    await page.getByRole('dialog', { name: 'File' }).getByRole('button', { name: 'New client…' }).click();
    const d = page.getByRole('dialog', { name: 'New client' });
    await d.locator('#nc-client-name').fill('Fit test');
    await d.getByText('Small network + rack (up to 25 users)', { exact: true }).click();
    await d.getByRole('button', { name: 'Create' }).click();
    await expect.poll(async () => page.evaluate(() => {
      const pane = document.querySelector('.react-flow')!.getBoundingClientRect();
      const nodes = [...document.querySelectorAll('.react-flow__node')].map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0);
      const zoom = Number(/scale\(([\d.]+)\)/.exec((document.querySelector('.react-flow__viewport') as HTMLElement).style.transform)?.[1]);
      const inside = nodes.every((r) => r.left >= pane.left - 1 && r.right <= pane.right + 1 && r.top >= pane.top - 1 && r.bottom <= pane.bottom + 1);
      // Nothing drawn under the legend.
      const lg = document.querySelector('.nc-legend')?.getBoundingClientRect();
      const clear = !lg || nodes.every((r) => r.right <= lg.left || r.left >= lg.right || r.bottom <= lg.top || r.top >= lg.bottom);
      return nodes.length > 5 && zoom <= 1 && inside && clear;
    }), { timeout: 5000 }).toBe(true);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
