import { test, expect } from '@playwright/test';

const cells = page => page.locator('.pl-table-block').filter({hasText:'メモ欄・KPI欄'}).locator('td.memo-cell:not(.kpi-cell)');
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
const retry = page => page.getByRole('button',{name:'未保存メモを再試行'});
const attempts = page => page.evaluate(()=>window.viewerFixture.attempts);
const hold = page => page.evaluate(() => { window.viewerFixture.delayWrite = true; });
const release = page => page.evaluate(() => {
  window.viewerFixture.delayWrite = false;
  window.viewerFixture.releaseWrite();
});
const saved = page => page.evaluate(() => JSON.parse(sessionStorage.testGrids || '[]').map(r => r.grid_json[0]));
test('rapid memo edits drain automatically, including a revert and other rows', async ({page}) => {
  await hold(page);
  await paste(page,'first');
  await page.waitForFunction(() => !!window.viewerFixture.releaseWrite);
  await paste(page,'next\tB\nother');
  await paste(page,'last');
  await release(page);
  await expect.poll(() => saved(page), {timeout:2500}).toEqual([['last','B'],['other','']]);
  await expect(retry(page)).toHaveCount(0);
  await page.evaluate(() => { window.viewerFixture.releaseWrite = null; });
  await hold(page);
  await paste(page,'temporary');
  await page.waitForFunction(() => !!window.viewerFixture.releaseWrite);
  await paste(page,'last');
  await release(page);
  await expect.poll(async () => (await saved(page)).at(-1)).toEqual(['last','B']);
  await expect(retry(page)).toHaveCount(0);
});
test('rapid formula bar typing keeps the latest text through a slow response', async ({page}) => {
  await hold(page);
  await cells(page).first().click();
  await page.keyboard.press('Escape');
  const bar = page.locator('.pl-section .formula-bar-input');
  await bar.fill('先');
  await page.waitForFunction(() => !!window.viewerFixture.releaseWrite);
  await bar.pressSequentially('abc');
  await expect(bar).toHaveValue('先abc', {timeout:1500});
  await release(page);
  await expect.poll(() => saved(page)).toEqual([['先abc','']]);
  await expect(bar).toHaveValue('先abc');
  await expect(retry(page)).toHaveCount(0);
  expect(await attempts(page)).toHaveLength(2);
});
test('IME preedit stays local until conversion ends and blur flushes the final draft', async ({page}) => {
  await cells(page).first().click();
  await page.keyboard.press('Escape');
  const bar = page.locator('.pl-section .formula-bar-input');
  await bar.focus();
  await bar.evaluate(el => {
    el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
    set.call(el,'かぶ');
    el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
  });
  await expect(bar).toHaveValue('かぶ');
  await page.waitForTimeout(600); // longer than the idle save interval
  expect(await attempts(page)).toHaveLength(0);
  await bar.evaluate(el => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
    set.call(el,'株');
    el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'株'}));
    el.blur();
  });
  await expect.poll(() => saved(page)).toEqual([['株','']]);
  expect(await attempts(page)).toHaveLength(1);
});
test('rapid saves, failure details and retry never move the table', async ({page}) => {
  await page.setViewportSize({width:1424,height:971});
  // The standalone fixture can scroll the document to focus the cell. Measure
  // the table inside its viewer, as in the fixed-height alerts pane.
  await page.locator('.company-viewer-panel').evaluate(el => { el.style.height = '100vh'; });
  const top = () => page.locator('.company-viewer-scroll-body').evaluate(el =>
    el.getBoundingClientRect().top - el.parentElement.getBoundingClientRect().top);
  const y = await top();
  await hold(page);
  await paste(page,'first');
  await page.waitForFunction(() => !!window.viewerFixture.releaseWrite);
  expect(await top()).toBe(y);
  await release(page);
  await expect(cells(page).first()).toHaveText('first');
  await page.evaluate(() => { window.viewerFixture.reject = [2]; });
  await paste(page,'second');
  await expect(retry(page)).toBeEnabled();
  expect(await top()).toBe(y);
  await page.locator('summary').filter({hasText:'未保存'}).click();
  expect(await top()).toBe(y);
  await retry(page).click();
  await expect(cells(page).first()).toHaveText('second');
  expect(await top()).toBe(y);
});
test('rapid inline edit followed by a direct click into the other column', async ({page}) => {
  await cells(page).first().click();
  const editor = page.locator('.pl-section .memo-inline-textarea');
  await editor.fill('左');
  await cells(page).nth(1).click();
  await expect(cells(page).nth(1).locator('textarea')).toBeFocused();
  await editor.fill('右');
  await editor.press('Enter');
  await expect.poll(() => saved(page),{timeout:2000}).toEqual([['左','右']]);
});
test('prior session drafts survive reload without silently replacing newer text', async ({page}) => {
  await page.evaluate(() => { window.viewerFixture.reject = [1]; });
  await paste(page,'older draft');
  await expect(retry(page)).toBeEnabled();
  await paste(page,'verified');
  await expect.poll(() => saved(page)).toEqual([['verified','']]);
  await page.reload();
  await select(page,'4180');
  await retry(page).click();
  await page.locator('summary').filter({hasText:'未保存'}).click();
  await expect(page.locator('.memo-draft')).toContainText('older draft');
  await expect(cells(page).first()).toHaveText('verified');
  await page.getByRole('button',{name:'保存先を採用してこの行の下書きを破棄'}).click();
  await expect(retry(page)).toHaveCount(0);
  expect(await attempts(page)).toHaveLength(0);
});
test('rapid queued edits never overwrite a competing change', async ({page}) => {
  await hold(page);
  await paste(page,'one');
  await page.waitForFunction(() => !!window.viewerFixture.releaseWrite);
  await paste(page,'two');
  await page.evaluate(() => { window.viewerFixture.concurrent = {col:0}; });
  await release(page);
  await expect(retry(page)).toBeEnabled();
  await expect(cells(page).first()).toHaveText('other');
  await page.locator('summary').filter({hasText:'未保存'}).click();
  await expect(page.locator('.memo-draft')).toContainText('two');
  await expect(page.locator('.memo-draft')).toContainText('競合');
});
for (const rejected of [[1],[2],[3],[1,2,3]]) {
  test('partial failure persists only unsaved rows ' + rejected.join(','), async ({page}) => {
    await page.evaluate(reject=>window.viewerFixture.reject=reject,rejected);
    await paste(page,'one\tx\ntwo\ty\nthree\tz');
    await expect.poll(()=>attempts(page)).toHaveLength(3);
    const original = await attempts(page);
    for (const [i,value] of ['one','two','three'].entries()) {
      if (rejected.includes(i+1)) await expect(cells(page).nth(i*2)).not.toHaveText(value);
      else await expect(cells(page).nth(i*2)).toHaveText(value);
    }
    await expect(retry(page)).toBeEnabled();
    await page.reload();
    await select(page,'4180');
    await retry(page).click();
    await expect(retry(page)).toHaveCount(0);
    expect(await attempts(page)).toEqual(rejected.map(n=>original[n-1]));
    await page.reload();
    await select(page,'4180');
    for (const [i,value] of ['one','x','two','y','three','z'].entries())
      await expect(cells(page).nth(i)).toHaveText(value);
  });
}
test('lost response is reconciled and never resubmitted', async ({page}) => {
  await page.evaluate(()=>window.viewerFixture.drop=1);
  await paste(page,'recovered');
  await expect(cells(page).first()).toHaveText('recovered');
  await expect(retry(page)).toHaveCount(0);
  await undo(page);
  expect(await attempts(page)).toHaveLength(1);
});
test('unconfirmed reply is scoped to user and ticker across reload', async ({page}) => {
  await page.evaluate(()=>Object.assign(window.viewerFixture,{drop:1,failRead:true}));
  await paste(page,'unknown');
  await expect(retry(page)).toBeVisible();
  await page.locator('summary').filter({hasText:'未保存'}).click();
  await expect(page.getByText(/再取得失敗/)).toBeVisible();
  await page.evaluate(()=>window.viewerFixture.offline=false);
  await select(page,'4720');
  await expect(retry(page)).toHaveCount(0);
  await page.evaluate(()=>window.viewerFixture.sign('other'));
  await select(page,'4180');
  await expect(retry(page)).toHaveCount(0);
  await page.reload(); await select(page,'4180');
  await retry(page).click();
  await expect(retry(page)).toHaveCount(0);
  expect(await attempts(page)).toHaveLength(0);
  await expect(cells(page).first()).toHaveText('unknown');
});
test('stale writes preserve concurrent edits and retry only untouched columns', async ({page}) => {
  await paste(page,'base\tkeep');
  await expect(cells(page).first()).toHaveText('base');
  await page.evaluate(()=>window.viewerFixture.concurrent={col:1});
  await paste(page,'next');
  await expect(retry(page)).toBeEnabled();
  await expect(cells(page).nth(1)).toHaveText('other');
  await retry(page).click();
  await expect(cells(page).first()).toHaveText('next');
  await expect(cells(page).nth(1)).toHaveText('other');
  await page.evaluate(()=>window.viewerFixture.concurrent={col:0});
  await paste(page,'conflict');
  await expect(cells(page).first()).toHaveText('other');
  const before=await attempts(page);
  await retry(page).click();
  await expect(retry(page)).toBeEnabled();
  expect(await attempts(page)).toEqual(before);
  await expect(cells(page).first()).toHaveText('other');
});
test('late completion after duplicate paste and rapid navigation cannot add undo', async ({page}) => {
  await page.evaluate(()=>window.viewerFixture.delayWrite=true);
  await paste(page,'pending');
  await page.waitForFunction(()=>!!window.viewerFixture.releaseWrite);
  await paste(page,'pending');
  await select(page,'4720');
  await select(page,'418A');
  await select(page,'4720');
  await page.evaluate(()=>window.viewerFixture.releaseWrite());
  await undo(page);
  expect(await writes(page)).toEqual(['4180']);
  await expect(cells(page).first()).not.toHaveText('pending');
  await expect(retry(page)).toHaveCount(0);
  await select(page,'4180');
  await retry(page).click();
  await expect(retry(page)).toHaveCount(0);
  expect(await attempts(page)).toHaveLength(1);
});
test('undo targets confirmed rows only, including newly inserted rows',async ({page})=>{
  await page.evaluate(()=>window.viewerFixture.reject=[2]);
  await paste(page,'a\nb\nc');
  await expect(retry(page)).toBeEnabled();
  const original=await attempts(page);
  await undo(page);
  await expect.poll(()=>attempts(page)).toHaveLength(5);
  expect((await attempts(page)).slice(3)).toEqual([original[0],original[2]]);
  await page.reload();await select(page,'4180');
  await expect(cells(page).first()).not.toHaveText('a');
  await expect(cells(page).nth(4)).not.toHaveText('c');
  await expect(retry(page)).toBeVisible();
});
for (const sheet of ['KPI','PCUM','PQ']) {
  test('formula control isolates sheet '+sheet+' after a switch',async ({page})=>{
    const cell=page.locator('[data-formula-sheet="'+sheet+'"][data-formula-row="0"][data-formula-col="0"]');
    const bar=page.locator('.pl-section .formula-bar-input');
    const action=page.getByRole('button',{name:'セルを元に戻す'});
    const calls=()=>page.evaluate(s=>s==='KPI'?window.viewerFixture.kpiWrites:window.viewerFixture.writes,sheet);
    await cell.click();await bar.fill('=31+10');await bar.press('Enter');
    await expect(cell).toHaveText('41');
    await expect.poll(calls).toEqual(['4180']);
    await action.click();
    await expect.poll(calls).toEqual(['4180','4180']);
    await cell.click();await bar.fill('=31+11');await bar.press('Enter');
    await expect.poll(calls).toHaveLength(3);
    await select(page,'4720');
    await cell.click();await action.click();await undo(page);
    expect(await calls()).toEqual(['4180','4180','4180']);
    await expect(cell).not.toHaveText('42');
  });
}
