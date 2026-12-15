import { test, expect } from '@playwright/test';

test.use({ isMobile: false, hasTouch: false });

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
