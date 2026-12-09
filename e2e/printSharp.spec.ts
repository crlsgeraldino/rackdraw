/*
 * Print (and "Save as PDF" / "Microsoft Print to PDF" from the print dialog) gets the diagrams and racks as lines and
 * text, not pictures, so they stay sharp at any size: the printout is captured as a PDF and read back with pdf.js.
 * (Soft shading such as shadows may still be small pictures.)
 */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { launch, newClient } from './app';

test('printed diagrams and racks are lines and text, not pictures', async () => {
  const a = await launch({ name: 'print-sharp' });
  try {
    const { page, app } = a;
    await newClient(page, 'E2E Print', 'Small network + rack (up to 25 users)');
    await page.locator('.react-flow__pane').click();
    await page.keyboard.press('Control+p');
    await page.getByRole('dialog', { name: 'Print' }).getByRole('button', { name: 'Print…' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed), { timeout: 60_000 }).toBe(1);
    // What the printer would get (the print-only copy is still in the page until "afterprint").
    const pdf = await app.evaluate(async ({ BrowserWindow }) => Buffer.from(await BrowserWindow.getAllWindows()[0].webContents.printToPDF({})).toString('base64'));
    const bytes = Buffer.from(pdf, 'base64');
    fs.writeFileSync(path.join(a.files, 'print.pdf'), bytes);

    const require = createRequire(path.resolve('package.json'));
    const pdfjs = await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
    const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
    // The diagram sheet and the rack sheet: device names, addresses and rack labels are real text, not part of a picture.
    const text = async (n: number) => (await (await doc.getPage(n)).getTextContent()).items.map((i: { str?: string }) => i.str ?? '').join(' ');
    const diagram = await text(1), rack = await text(2);
    expect(diagram).toContain('Core switch');
    expect(diagram).toContain('10.0.0.1');
    expect(rack).toContain('Patch panel A');
    expect(rack).toContain('U17');
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
