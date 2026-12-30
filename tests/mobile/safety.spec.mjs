import { test, expect } from '@playwright/test';

const search = async (page, ticker) => {
  const input = page.locator('#ticker-input');
  await input.fill(ticker);
  await input.press('Enter');
};
const waitForPl = async (page, code, value) => {
  await expect(page.locator('.ticker-badge')).toHaveText(code);
  await expect(page.locator('tr[data-table="cumulative"]').last()
    .locator('td[data-formula-ref$="|0"]')).toHaveText(value);
};
test.beforeEach(async ({ page }) => {
  await page.goto('/?screen=viewer&searchFixture&safety');
  await expect(page.locator('#ticker-input')).toBeEnabled();
});

test('news retrieval failure is not an empty result and clears on navigation', async ({ page }) => {
  const section = page.locator('.company-news-section');
  await page.evaluate(() => Object.assign(window.viewerFixture, { failNews: true, scan: 'completed' }));
  await search(page, '4180');
  await expect(section).toContainText('ニュースを取得できません');
  await expect(section).toContainText('最終ニュースチェック');
  await expect(section).not.toContainText('ニュースはまだありません');
  await page.evaluate(() => Object.assign(window.viewerFixture, { failNews: false, scan: null }));
  await search(page, '4720');
  await waitForPl(page, '4720', '5,621');
  await expect(section).toContainText('ニュースはまだありません');
  await expect(section).not.toContainText('取得できません');
  await expect(section).not.toContainText('最終ニュースチェック');
});

test('scan failure and unavailable scan metadata preserve independent headlines', async ({ page }) => {
  const section = page.locator('.company-news-section');
  await page.evaluate(() => Object.assign(window.viewerFixture, { article: true, scan: 'failed' }));
  await search(page, '4180');
  await expect(section).toContainText('確認記事 4180');
  await expect(section).toContainText('ニュースチェックに失敗');
  await expect(section).not.toContainText('新規ニュース 0件');
  await page.evaluate(() => { window.viewerFixture.failScan = true; });
  await search(page, '4720');
  await expect(section).toContainText('確認記事 4720');
  await expect(section).toContainText('チェック状況を取得できません');
  await expect(section).not.toContainText('確認記事 4180');
});

test('a cached company reloads market, per-share and actions including the new price', async ({ page }) => {
  await search(page, '4180');
  await waitForPl(page, '4180', '43,737');
  await expect(page.locator('#valuation-card')).toContainText('3,000');
  await search(page, '4720');
  await waitForPl(page, '4720', '5,621');
  await page.evaluate(() => {
    window.viewerFixture.price = 4321;
    window.viewerFixture.requests = [];
  });
  await search(page, '4180');
  await waitForPl(page, '4180', '43,737');
  await expect(page.locator('#valuation-card')).toContainText('4,321');
  const calls = await page.evaluate(() => window.viewerFixture.requests.filter(x => x[1] === '4180').map(x => x[0]));
  expect(calls.filter(t => t === 'market_data')).toHaveLength(2);
  expect(calls).toContain('per_share_data');
});

test('a delayed A response cannot replace B, including after the next render', async ({ page }) => {
  await page.evaluate(() => { window.viewerFixture.pause = '4180'; });
  await search(page, '4180');
  await page.waitForFunction(() => !!window.viewerFixture.release);
  await search(page, '4720');
  await waitForPl(page, '4720', '5,621');
  await page.evaluate(async () => {
    window.viewerFixture.release();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await waitForPl(page, '4720', '5,621');
  await expect(page.locator('.company-name')).toHaveText('検証企業 4720');
});

test('a failed cached PL refresh keeps the last PL but still refreshes the price', async ({ page }) => {
  await search(page, '4180');
  await waitForPl(page, '4180', '43,737');
  await search(page, '4720');
  await waitForPl(page, '4720', '5,621');
  await page.evaluate(() => { window.viewerFixture.failPl = true; window.viewerFixture.price = 5432; });
  await search(page, '4180');
  await waitForPl(page, '4180', '43,737');
  await expect(page.locator('#valuation-card')).toContainText('5,432');
});

test('memo paste is scoped by ticker, reloads and rolls back a rejected save', async ({ page }) => {
  const first = page.locator('.pl-table-block').filter({ hasText: 'メモ欄・KPI欄' }).locator('td.memo-cell').first();
  const paste = async text => {
    await first.click();
    // Exit text editing and paste into the selected grid cell.
    await page.keyboard.press('Escape');
    await expect(first).not.toHaveClass(/memo-cell-editing/);
    await first.evaluate((el, value) => {
      const data = new DataTransfer();
      data.setData('text/plain', value);
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: data });
      el.dispatchEvent(event);
    }, text);
  };
  await search(page, '4180');
  await waitForPl(page, '4180', '43,737');
  await paste('test-first\ttest-second');
  await expect.poll(() => page.evaluate(() => window.viewerFixture.writes)).toEqual(['4180']);
  await expect(first).toContainText('test-first');
  await search(page, '4720');
  await waitForPl(page, '4720', '5,621');
  await expect(first).not.toContainText('test-first');
  await page.reload();
  await search(page, '4180');
  await expect(first).toContainText('test-first');
  await page.evaluate(() => { window.viewerFixture.failSave = true; });
  await paste('test-rejected');
  await expect(page.getByText(/一部メモの保存に失敗/)).toBeVisible();
  await expect(first).toContainText('test-first');
  expect(await page.evaluate(() => window.viewerFixture.writes)).toEqual([]);
});

test('a missing 2Q status response is distinct from a successful empty response', async ({ page }) => {
  await page.evaluate(() => { window.viewerFixture.failStatus = true; });
  await search(page,'4180');
  await waitForPl(page,'4180','43,737');
  await expect(page.getByText(/2Q予想の公表状態を取得できません/)).toBeVisible();
  await page.evaluate(() => { window.viewerFixture.failStatus = false; });
  await search(page,'4720');
  await waitForPl(page,'4720','5,621');
  await expect(page.getByText(/2Q予想の公表状態を取得できません/)).toHaveCount(0);
});

test('focus during a pending load cannot issue a parallel PL refresh',async ({page})=>{
  await page.evaluate(()=>{window.viewerFixture.pause='4180'});
  await search(page,'4180');
  await page.waitForFunction(()=>!!window.viewerFixture.release && !!document.querySelector('.ticker-badge'));
  await page.evaluate(async ()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    window.dispatchEvent(new Event('focus'));
    await new Promise(resolve=>requestAnimationFrame(resolve));
  });
  const attempts=await page.evaluate(()=>window.viewerFixture.requests.filter(([t])=>t==='api_latest_financials_canonical').length);
  expect(attempts).toBe(1);
  await page.evaluate(()=>{window.viewerFixture.pause='';window.viewerFixture.release()});
  await waitForPl(page,'4180','43,737');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect.poll(()=>page.evaluate(()=>window.viewerFixture.requests.filter(([t])=>t==='api_latest_financials_canonical').length)).toBe(2);
});

test('one complete memo read preserves the wide manual table', async ({page})=>{
  await page.evaluate(()=>sessionStorage.setItem('testGrids',JSON.stringify([
    {ticker:'4180',period:'__manual_pl_cum__',quarter:'MANUAL',grid_json:[['1','2','343']]},
    {ticker:'4180',period:'__manual_segment_manual_headers__',quarter:'MANUAL_HEADER',grid_json:[['first','second','third']]}
  ])));
  await page.reload();
  await search(page,'4180');
  await waitForPl(page,'4180','43,737');
  await expect(page.locator('[data-formula-sheet="PCUM"][data-formula-row="0"][data-formula-col="2"]')).toHaveText('343');
  expect(await page.evaluate(()=>window.viewerFixture.requests.filter(([t])=>t==='company_memo_grids').length)).toBe(1);
});

test('unavailable memo data is not an empty editable manual table', async ({page})=>{
  await page.evaluate(()=>{window.viewerFixture.offline=true});
  await search(page,'4180');
  await waitForPl(page,'4180','43,737');
  await expect(page.getByText(/メモを取得できません/)).toBeVisible();
  await page.evaluate(()=>{window.viewerFixture.offline=false});
  await search(page,'4720');
  await waitForPl(page,'4720','5,621');
  await expect(page.getByText(/メモを取得できません/)).toHaveCount(0);
});
