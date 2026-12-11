/**
 * 1.27.0 floor plans in the real app: stairs and cubicles from the Shapes window, a seat label, turning by the angle
 * box, the slider and Rotate Right, left and right doors and a double door at any angle, and the Visio export carrying the turned items.
 * 1.28.0: a sliding door set into a wall (the wall cut where it goes), Shapes window search finding the new shapes.
 */
import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { chooseFile, exportAs, launch, newClient, tab } from './app';

test('stairs, cubicles and turned doors go on a floor plan and into Visio', async () => {
  const a = await launch({ name: 'floorplan' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Fixtures', 'Office floor plan');
    const fixtures = page.locator('.react-flow__node-shape');
    const before = await fixtures.count();

    // Stairs and a 4-pod from the Shapes window (the keyboard's drag and drop).
    for (const name of ['Stairs', '4-pod']) {
      const tile = page.getByRole('button', { name: `${name}: add to the page`, exact: true });
      await tile.scrollIntoViewIfNeeded();
      await tile.press('Enter');
      await expect(fixtures).toHaveCount(before + (name === 'Stairs' ? 1 : 2));
    }
    // The pod is selected: give it a seat label and turn it 30° by the angle box.
    const props = page.locator('aside').last();
    await expect(props.getByText(/Floor plan · 4-pod/)).toBeVisible();
    await props.getByRole('textbox').first().fill('C-12');
    await props.getByLabel('Angle (degrees)').fill('30');
    const pod = fixtures.last();
    await expect(pod).toContainText('C-12');
    await expect(pod.locator('div[style*="rotate(30deg)"]').first()).toBeAttached();

    // A door, turned past the right angles with Rotate Right (90° from where it is).
    const door = page.getByRole('button', { name: 'Left door: add to the page', exact: true });
    await door.scrollIntoViewIfNeeded();
    await door.press('Enter');
    await expect(fixtures).toHaveCount(before + 3);
    await props.getByLabel('Angle (degrees)').fill('45');
    await tab(page, 'Home');
    await page.locator('header').getByRole('button', { name: 'Rotate Right' }).first().click();
    await expect(props.getByLabel('Angle (degrees)')).toHaveValue('135');

    // A right door: hinged on the right (drawn mirrored); the Hinge buttons switch it.
    const right = page.getByRole('button', { name: 'Right door: add to the page', exact: true });
    await right.scrollIntoViewIfNeeded();
    await right.press('Enter');
    await expect(props.getByRole('button', { name: 'Right', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(fixtures.last().locator('g[transform^="matrix(-1"]')).toHaveCount(1);
    await props.getByRole('button', { name: 'Left', exact: true }).click();
    await expect(fixtures.last().locator('g[transform^="matrix(-1"]')).toHaveCount(0);
    await props.getByRole('button', { name: 'Right', exact: true }).click();
    await expect(fixtures).toHaveCount(before + 4);

    // A double door: two leaves, turned with the slider.
    const dbl = page.getByRole('button', { name: 'Double door: add to the page', exact: true });
    await dbl.scrollIntoViewIfNeeded();
    await dbl.press('Enter');
    await expect(fixtures).toHaveCount(before + 5);
    await expect(props.getByLabel('Double door')).toBeChecked();
    await props.getByLabel('Turn (slider)').fill('200');
    await expect(props.getByLabel('Angle (degrees)')).toHaveValue('200');
    await expect(fixtures.last().locator('svg line')).toHaveCount(4);

    // A wall, then a sliding door dropped on it: it goes into the wall, cutting it where it is.
    const wallTile = page.getByRole('button', { name: 'Wall: add to the page', exact: true });
    await wallTile.scrollIntoViewIfNeeded();
    await wallTile.press('Enter');
    const search = page.getByLabel('Search shapes');
    await search.fill('sliding');
    const sliding = page.getByRole('button', { name: 'Sliding door: add to the page', exact: true });
    await expect(page.getByRole('button', { name: 'Toilet: add to the page', exact: true })).toHaveCount(0);
    await sliding.press('Enter');
    await expect(fixtures).toHaveCount(before + 6);
    await expect(props.getByText(/Floor plan · Sliding door/)).toBeVisible();
    await expect(fixtures.last().locator('rect[style*="--nc-page"]')).toHaveCount(1);
    // The search finds the restroom shapes under their heading.
    await search.fill('toilet');
    await expect(page.getByText('Restrooms and Break Room')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Toilet stall: add to the page', exact: true })).toBeVisible();
    await search.fill('');

    // Visio: the fixtures and the turned door are in the drawing, tagged so RackDraw opens them again.
    const file = await exportAs(a, 'Visio drawing (.vsdx)');
    if (process.env.RD_KEEP_VSDX) fs.copyFileSync(file, process.env.RD_KEEP_VSDX);
    const zip = unzipSync(new Uint8Array(fs.readFileSync(file)));
    const xml = Object.entries(zip).filter(([n]) => /visio\/pages\/page\d+\.xml$/.test(n)).map(([, v]) => strFromU8(v)).join('\n');
    expect(xml).toMatch(/V="stairs"/);
    expect(xml).toMatch(/V="cubicle-4"/);
    expect(xml).toContain('C-12');
    expect(xml).toMatch(/N="Value" V="135"/);
    expect(xml).toContain('Double door');
    expect(xml).toMatch(/V="door-sliding"/);
    expect(xml).toContain('Wall gap');

    // Opened again in RackDraw: the same shapes come back, the unlabelled stairs too, at their angles.
    const shapes = await fixtures.count();
    await page.locator('header button', { hasText: /^File$/ }).click();
    await chooseFile(page, file, () => page.getByRole('dialog', { name: 'File' }).getByRole('button', { name: /^Open…/ }).click());
    await expect.poll(() => a.messages.at(-1) ?? '', { timeout: 30_000 }).toMatch(/Opened .*\.vsdx/);
    // (The title block's cells come in as text boxes too: count what draws more than one outline.)
    const drawn = () => fixtures.evaluateAll((ns) => ns.filter((n) => n.querySelectorAll('svg polygon, svg polyline, svg path, svg line, svg rect, svg ellipse').length >= 2).length);
    await expect.poll(drawn).toBe(shapes);
    await expect(fixtures.filter({ hasText: 'C-12' })).toHaveCount(1);
    await expect(page.locator('.react-flow__node-shape div[style*="rotate(30deg)"]').first()).toBeAttached();
    await expect(page.locator('.react-flow__node-shape div[style*="rotate(135deg)"]').first()).toBeAttached();
    await expect(page.locator('.react-flow__node-shape div[style*="rotate(200deg)"]').first().locator('svg line')).toHaveCount(4);
    // The sliding door is still cut into its wall.
    await expect(page.locator('.react-flow__node-shape rect[style*="--nc-page"]')).toHaveCount(1);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
