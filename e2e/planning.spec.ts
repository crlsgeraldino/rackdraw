/*
 * The 1.25 additions in the app: cables from a switch's pasted output, what fails with a device, the single points of
 * failure, the cutover plan (Word), the IT Glue export and the contractor copy.
 */
import fs from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { expect, test } from '@playwright/test';
import { launch, newClient, newFile, tab } from './app';

const CDP = `IDF-X#show cdp neighbors
Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID
Lobby-Phone      Gig 1/0/22        170              H P M  IP Phone  Port 1
AP-Hall          Gig 1/0/23        140              T B I  AIR-AP2802 Gig 0
`;

test('switch output, failure impact, cutover plan, IT Glue and a contractor copy', async () => {
  const a = await launch({ name: 'planning' });
  try {
    const { page } = a;
    await newClient(page, 'E2E Planning', 'Small network + rack (up to 25 users)');

    // Cables from a switch's CDP neighbours: the output names a switch the drawing doesn't have; pick the core switch.
    await tab(page, 'Data');
    await page.locator('header').getByRole('button', { name: 'Excel Data' }).click();
    await page.getByRole('menuitem', { name: /Import from switch output/ }).click();
    const paste = page.getByRole('dialog', { name: 'Import from switch output' });
    await paste.getByLabel('Switch output').fill(CDP);
    await expect(paste.getByText('IDF-X (new: not on the drawing)')).toBeAttached();
    await expect(paste.getByText('2 neighbours')).toBeVisible();
    await paste.getByLabel('Switch the output is from').selectOption('Core switch');
    await paste.getByRole('button', { name: 'Next: check 2 cables' }).click();
    const check = page.getByRole('dialog', { name: 'Import from switch output' });
    const add = check.getByRole('button', { name: /^Add \d+ cables?$/ });
    await expect(add).toBeEnabled();
    const n = Number(/\d+/.exec((await add.textContent()) ?? '')![0]);
    expect(n).toBeGreaterThan(0);
    const before = await page.locator('.react-flow__edge').count();
    await add.click();
    await expect(page.locator('.react-flow__edge')).toHaveCount(before + n);
    await expect(page.locator('.react-flow__node-device', { hasText: 'AP-Hall' })).toHaveCount(1);

    // What fails with the core switch.
    await page.locator('.react-flow__node-device', { hasText: 'Core switch' }).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'What if this fails?' }).click();
    const bar = page.getByRole('status', { name: 'Failure impact' });
    await expect(bar).toContainText('If Core switch fails');
    await expect(bar).toContainText(/go(es)? down/);
    await bar.getByRole('button', { name: /Details/ }).click();
    await expect(bar.getByText('AP-Hall')).toBeVisible();
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Escape');
    await expect(bar).toBeHidden();

    // The single points of failure, then one shown on the drawing.
    await tab(page, 'Review');
    await page.locator('header').getByRole('button', { name: 'Failure Impact' }).click();
    const spof = page.getByRole('dialog', { name: 'Failure impact' });
    await expect(spof.getByRole('cell', { name: 'Core switch', exact: true })).toBeVisible();
    await spof.getByRole('row', { name: /Core switch/ }).getByRole('button', { name: 'Show' }).first().click();
    await expect(spof).toBeHidden();
    await expect(bar).toBeVisible();
    await bar.getByRole('button', { name: 'Clear' }).click();

    // The cutover plan: nothing planned, then a planned switch.
    await page.locator('header').getByRole('button', { name: 'Cutover Plan' }).click();
    const plan = page.getByRole('dialog', { name: 'Cutover plan' });
    await expect(plan.getByText('Nothing is planned yet.')).toBeVisible();
    await plan.getByRole('button', { name: 'Close' }).last().click();
    await page.locator('.react-flow__node-device', { hasText: 'Core switch' }).first().click();
    await page.locator('label', { hasText: /^Status/ }).locator('select').first().selectOption('planned');
    await page.locator('header').getByRole('button', { name: 'Cutover Plan' }).click();
    await expect(plan.getByText(/^(Mount|Install) Core switch/)).toBeVisible();
    await expect(plan.getByText('Connect Core switch', { exact: false }).first()).toBeVisible();
    let files = new Set(fs.readdirSync(a.files));
    await plan.getByRole('button', { name: 'Word (.docx)' }).click();
    const docx = fs.readFileSync(await newFile(a.files, files));
    expect(strFromU8(unzipSync(docx)['word/document.xml'])).toContain('Cutover plan: E2E Planning');
    await plan.getByRole('button', { name: 'Close' }).last().click();

    // IT Glue: configurations, contacts and the location in one .zip.
    await page.locator('header button', { hasText: /^File$/ }).click();
    const fileView = page.getByRole('dialog', { name: 'File' });
    await fileView.getByRole('button', { name: 'Export for IT Glue' }).click();
    const itg = page.getByRole('dialog', { name: 'Export for IT Glue' });
    await itg.getByLabel('Organization name in IT Glue').fill('E2E Planning LLC');
    files = new Set(fs.readdirSync(a.files));
    await itg.getByRole('button', { name: 'Save .zip' }).click();
    const zip = unzipSync(fs.readFileSync(await newFile(a.files, files)));
    const configs = strFromU8(zip['configurations.csv']);
    expect(configs.split('\r\n')[0]).toBe('organization,name,configuration_type,configuration_status,hostname,primary_ip,default_gateway,mac_address,serial_number,asset_tag,manufacturer,model,operating_system_notes,position,notes,purchased_at,warranty_expires_at,location');
    expect(configs).toContain('E2E Planning LLC,Core switch,Switch,Planned');
    await itg.getByRole('button', { name: 'Cancel' }).click();

    // The contractor copy: a new client without the IPs.
    await fileView.getByRole('button', { name: 'Contractor copy', exact: true }).click();
    await page.getByRole('dialog', { name: 'Contractor copy' }).getByRole('button', { name: 'Make the copy' }).click();
    await expect.poll(() => a.messages.join(' ')).toContain('Made "E2E Planning (contractor copy)"');
    await expect(fileView).toBeHidden();
    const ips = await page.locator('.react-flow__node-device').allInnerTexts();
    expect(ips.join(' ')).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    expect(a.errors).toEqual([]);
  } finally {
    await a.close();
  }
});
