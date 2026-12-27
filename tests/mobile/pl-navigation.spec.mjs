import { test, expect } from '@playwright/test';

test.use({ isMobile: false, hasTouch: false });

test('successive company searches replace PL sales including a cached ticker', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?screen=tdnet&searchFixture');
  const input = page.getByRole('textbox', { name: '企業検索', exact: true });
  const pl = page.locator('.company-viewer-scroll-body .pl-section');
  const latestSales = table => pl.locator(`tr[data-table="${table}"]`).last().locator('td[data-formula-ref$="|0"]');
  for (const [code, cumulative, standalone, action] of [
    ['4180', '43,737', '12,701', 'enter'],
    ['4720', '5,621', '1,268', 'enter'],
    ['418A', '1,190', '645', 'load'],
    ['4180', '43,737', '12,701', 'candidate'],
  ]) {
    await input.fill(code);
    if (action === 'enter') await input.press('Enter');
    else if (action === 'load') await page.getByRole('button', { name: '読込', exact: true }).click();
    else await page.locator('.search-dropdown-item').filter({ hasText: code }).click();
    await expect(page.locator('.ticker-badge')).toHaveText(code);
    await expect(page.locator('.company-name')).toHaveText(`検証企業 ${code}`);
    await expect(pl).toHaveCount(1);
    await expect(latestSales('cumulative')).toHaveText(cumulative);
    await expect(latestSales('standalone')).toHaveText(standalone);
  }
});

test('company search puts PL and guidance at the same position as an alert', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 720 });
  await page.goto('/?screen=tdnet&plFixture=half');
  await page.locator('.alert-card').first().click();
  const body = page.locator('.company-viewer-scroll-body');
  const input = page.locator('#ticker-input');
  const scrollTop = () => body.evaluate(el => el.scrollTop);
  await expect(body.locator('[data-forecast-quarter="FY"]')).toContainText('2,600');
  await expect.poll(scrollTop).toBeGreaterThan(0);
  const alertPosition = await scrollTop();

  for (const action of ['load', 'enter', 'candidate']) {
    await test.step(action, async () => {
      await body.evaluate(el => { el.scrollTop = 0; });
      await input.fill('');
      await input.fill(action === 'candidate' ? '418' : '418A');
      const candidate = page.locator('.search-dropdown-item').filter({ hasText: '418A' });
      await expect(candidate).toBeVisible();
      if (action === 'load') await page.getByRole('button', { name: '読込', exact: true }).click();
      else if (action === 'enter') await input.press('Enter');
      else await candidate.click();
      await expect(input).toHaveValue('418A');
      await expect.poll(scrollTop).toBeCloseTo(alertPosition, 0);
    });
  }
});

test('2Q and FY numbers stay on cumulative PL columns after resizing and scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 768 });
  await page.goto('/?screen=tdnet&plFixture=half');
  await page.locator('.alert-card').first().click();
  const grid = page.locator('.pl-forecast-grid');
  await expect(grid.locator('.pl-summary-period')).toHaveText(['2026-11-30 2Q予想', '2026-11-30 FY予想']);
  await expect(grid.locator('[data-forecast-quarter="2Q"] .pl-summary-label')).toHaveText(['親会社株主帰属純利益', 'EPS']);
  await expect(grid.locator('[data-forecast-quarter="FY"] .pl-summary-label')).toHaveText(['経常利益', '親会社株主帰属純利益', 'EPS']);
  await expect(grid.locator('[data-metric="sales"]')).toHaveText(['1,200', '2,600']);
  await expect(grid.locator('[data-metric="profit"]')).toHaveText(['99', '458']);
  await expect(grid.locator('[data-metric="margin"]')).toHaveText(['8.3%', '17.6%']);
  await expect(grid.locator('[data-formula-ref="FY|0|4"]')).toHaveText('458');
  await expect(grid.locator('[data-formula-ref="FY|0|7"]')).toHaveText('126.82円');

  // Compare rendered text, including column padding and borders, not just cell boxes.
  const alignmentError = () => grid.evaluate(el => {
    const right = node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().right;
    };
    const actual = el.closest('.pl-scroll-area').querySelector('tr[data-table="cumulative"][data-period="2026-11-30"]');
    const [half, fy] = el.querySelectorAll('.pl-summary-bar');
    const value = (row, key) => row.querySelector(`[data-metric="${key}"] .pl-summary-value`);
    const errors = [half, fy].map(row => {
      const bottoms = Array.from(row.querySelectorAll('.pl-summary-value'), cell => cell.getBoundingClientRect().bottom);
      return Math.max(...bottoms) - Math.min(...bottoms);
    });
    for (const [key, col] of [['sales', 2], ['profit', 6], ['margin', 7], ['net'], ['eps']]) {
      const a = value(half, key), b = value(fy, key);
      errors.push(Math.abs(right(a) - right(b)));
      if (col !== undefined) errors.push(Math.abs(right(b) - right(actual.cells[col])));
      for (const cell of [a, b]) errors.push(cell.scrollWidth - cell.clientWidth);
    }
    return Math.max(...errors);
  });
  await expect.poll(alignmentError).toBeLessThanOrEqual(1);

  const sales = page.locator('.pl-table thead').first().locator('th').nth(2);
  const handle = await sales.locator('.resize-handle').boundingBox();
  const width = (await sales.boundingBox()).width;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 60, handle.y + handle.height / 2);
  await page.mouse.up();
  await expect.poll(async () => (await sales.boundingBox()).width).toBeGreaterThan(width + 50);
  await expect.poll(alignmentError).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 390, height: 844 });
  const pane = page.locator('.pl-scroll-area').first();
  await pane.evaluate(el => { el.scrollLeft = 320; });
  await expect.poll(() => pane.evaluate(el => el.scrollLeft)).toBeGreaterThan(300);
  await expect.poll(alignmentError).toBeLessThanOrEqual(1);
});

for (const { fixture, height, quarter, tallBar } of [
  { fixture: 'fy', height: 900, quarter: '2Q' },
  { fixture: 'half', height: 720, quarter: '1Q' },
  { fixture: 'half', height: 640, quarter: '1Q', tallBar: true },
  { fixture: 'none', height: 768, quarter: '2Q' },
]) {
  test(`alert opens the latest PL actual and available FY guidance (${fixture}, ${height}px)`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height });
    if (tallBar) await page.addInitScript(() => localStorage.setItem('formula-bar-height', '260'));
    await page.goto('/?screen=tdnet&plFixture=' + fixture);
    await page.locator('.alert-card').first().click();
    const body = page.locator('.company-viewer-scroll-body');
    const actual = body.locator(`tr[data-table="cumulative"][data-period="2026-11-30"][data-quarter="${quarter}"]`);
    const fy = body.locator('[data-forecast-quarter="FY"]');
    await expect(actual).toContainText(quarter === '2Q' ? '1,190' : '545');
    await expect(body.locator('[data-forecast-quarter="2Q"]')).toHaveCount(fixture === 'half' ? 1 : 0);
    if (fixture === 'none') await expect(fy).toHaveCount(0);
    else await expect(fy).toContainText('2,600');

    // A visible DOM node can still sit below the pane or behind its sticky header.
    await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    const header = await actual.evaluate(row => row.closest('table').tHead.getBoundingClientRect().bottom);
    const row = await actual.boundingBox();
    const bottom = await body.evaluate(el => el.getBoundingClientRect().top + el.clientTop + el.clientHeight);
    expect(row.y).toBeGreaterThanOrEqual(header);
    expect(row.y + row.height).toBeLessThanOrEqual(bottom);
    if (tallBar) {
      // If the two cannot fit, keep the actual just below the sticky header.
      expect(row.y - header).toBeLessThan(2);
    } else if (fixture === 'none') {
      const expectedBottom = await body.evaluate(el => el.getBoundingClientRect().bottom - Math.min(48, el.clientHeight * 0.08));
      expect(Math.abs(row.y + row.height - expectedBottom)).toBeLessThan(1);
    } else {
      const bar = await fy.boundingBox();
      expect(bar.y + bar.height).toBeLessThanOrEqual(bottom);
    }
  });
}
