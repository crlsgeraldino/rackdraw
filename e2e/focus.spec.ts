/** View → Focus: one VLAN stays, the rest of the page fades; Esc shows everything. */
import { expect, test } from '@playwright/test';
import { launch, newClient, tab } from './app';

test('focusing a VLAN fades what is not on it', async () => {
  const a = await launch({ name: 'focus' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Focus', 'Small network + rack (up to 25 users)');
    await tab(page, 'View');
    const pick = page.getByRole('combobox', { name: 'Focus on a network' });
    const voice = (await pick.locator('option').allTextContents()).find((t) => /^VLAN 20/.test(t));
    expect(voice, 'the template plans a voice VLAN').toBeTruthy();
    await pick.selectOption({ label: voice! });
    const bar = page.getByRole('status', { name: 'Focus' });
    await expect(bar.getByRole('combobox', { name: 'Focus on another network' })).toHaveValue('vlan:20');
    await expect(bar).toContainText(/\d+ devices? · \d+ cables? on this page/);
    const opacities = () => page.evaluate(() => {
      const op = (el: Element) => Number(getComputedStyle(el).opacity);
      const edges = [...document.querySelectorAll('.react-flow__edge')].map(op);
      const devices = [...document.querySelectorAll('.react-flow__node-device')].map(op);
      return { edgesOn: edges.filter((o) => o === 1).length, edgesOff: edges.filter((o) => o < 0.5).length, devOn: devices.filter((o) => o === 1).length, devOff: devices.filter((o) => o < 0.5).length };
    });
    await expect.poll(async () => { const o = await opacities(); return o.edgesOn > 0 && o.edgesOff > 0 && o.devOn > 0 && o.devOff > 0; }).toBe(true);
    await page.screenshot({ path: process.env.RD_SHOT ?? 'C:/Users/CARLOS~1/AppData/Local/Temp/claude/e3ae9da215294fb5/aed11c76-79e3-4973-b563-76d63a4102c8/scratchpad/focus.png' });
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
    await expect.poll(async () => (await opacities()).devOff).toBe(0);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
