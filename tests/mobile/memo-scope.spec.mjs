import { test, expect } from '@playwright/test';

const cells = page => page.locator('.pl-table-block').filter({hasText:'メモ欄・KPI欄'}).locator('td.memo-cell');
const writes = page => page.evaluate(() => window.viewerFixture.writes);
async function select(page, ticker) {
  const input = page.locator('#ticker-input');
  await input.fill(ticker);
  await input.press('Enter');
  await expect(page.locator('.ticker-badge')).toHaveText(ticker);
  await expect(cells(page).first()).toBeVisible();
}
async function paste(page, text) {
  const cell = cells(page).first();
  await cell.click();
  await page.keyboard.press('Escape');
  await cell.evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    const ev = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', {value:data});
    el.dispatchEvent(ev);
  }, text);
}
async function undo(page) {
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+z');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
test.beforeEach(async ({page}) => {
  await page.goto('/?screen=viewer&searchFixture&safety');
  await select(page, '4180');
});
test('Undo never writes to either company across A B or cached A B A', async ({page}) => {
  await paste(page, 'edit1');
  await expect(cells(page).first()).toHaveText('edit1');
  await paste(page, 'edit2');
  await expect(cells(page).first()).toHaveText('edit2');
  await select(page, '4720');
  await undo(page);
  expect(await writes(page)).toEqual(['4180','4180']);
  await expect(cells(page).first()).not.toContainText('edit');
  await select(page, '4180');
  await undo(page);
  await expect(cells(page).first()).toHaveText('edit2');
  expect(await writes(page)).toEqual(['4180','4180']);
});
test('Undo in an input stays native and one grid shortcut undoes one edit', async ({page}) => {
  await paste(page, 'first');
  await expect(cells(page).first()).toHaveText('first');
  await paste(page, 'second');
  await expect(cells(page).first()).toHaveText('second');
  await page.locator('#ticker-input').press('Control+z');
  expect(await writes(page)).toHaveLength(2);
  await cells(page).first().click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(cells(page).first()).toHaveText('first');
  expect(await writes(page)).toHaveLength(3);
});
test('same account re-login invalidates history', async ({page}) => {
  await paste(page,'beforeLogin');
  await expect(cells(page).first()).toHaveText('beforeLogin');
  await page.evaluate(()=>window.viewerFixture.sign(null));
  await expect(page.locator('#ticker-input')).toHaveCount(0);
  await page.evaluate(()=>window.viewerFixture.sign('original'));
  await select(page,'4180');
  await undo(page);
  expect(await writes(page)).toEqual(['4180']);
  await expect(cells(page).first()).toHaveText('beforeLogin');
});
