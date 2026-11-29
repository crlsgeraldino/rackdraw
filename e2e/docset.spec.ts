/** The PDF report is a document set: a cover, then the sheet index with numbered sheets, then the sheets. */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { exportAs, launch, newClient } from './app';

test('the PDF report opens with a cover page and a sheet index', async () => {
  const a = await launch({ name: 'docset' });
  try {
    await newClient(a.page, 'E2E Docset', 'Small network + rack (up to 25 users)');
    const file = await exportAs(a, 'PDF report');
    // jsPDF writes its text uncompressed, so the PDF's text can be read straight from the file.
    const pdf = fs.readFileSync(file, 'latin1');
    expect(pdf).toContain('NETWORK DOCUMENTATION');
    expect(pdf).toContain('Sheet index');
    expect(pdf).toContain('NW-01');
    expect(pdf).toContain('RK-01');
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
