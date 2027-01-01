import { test, expect } from '@playwright/test';

test.use({ isMobile: false, hasTouch: false, viewport: { width: 1440, height: 850 } });

async function dragBy(page, bar, delta) {
  await bar.scrollIntoViewIfNeeded();
  const box = await bar.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + delta, y, { steps: 4 });
  await page.mouse.up();
}

test('catalyst bars resize independently and profit text is left aligned', async ({ page }) => {
  await page.goto('/?ticker=418A&catalystFixture');
  const list = page.locator('.cv-catalysts');
  const bar = list.getByRole('separator', { name: '発生予定とイベントの列幅を調整' });
  const profitBar = list.getByRole('separator', { name: 'イベントと利益寄与の見込みの列幅を調整' });
  for (const handle of [bar, profitBar]) {
    await expect(handle.locator('svg')).toBeVisible();
    expect((await handle.boundingBox()).width).toBeGreaterThanOrEqual(28);
  }
  // A wide financial table must not spread the columns across the scroll area.
  await page.locator('.company-page-wide-content').evaluate(el => { el.style.width = '5400px'; });
  await bar.scrollIntoViewIfNeeded();
  const offsets = () => list.locator('.cv-cols:visible').evaluateAll(rows => rows.map(row =>
    Math.round(row.children[1].getBoundingClientRect().left - row.children[0].getBoundingClientRect().left)));
  await expect.poll(offsets).toEqual([216, 216, 216]);
  expect(await list.evaluate(el => el.offsetWidth <= el.closest('.company-viewer-scroll-body').clientWidth)).toBe(true);
  const profitOffsets = () => list.locator('.cv-cols').evaluateAll(rows => rows.map(row => {
    const range = document.createRange();
    range.selectNodeContents(row.children[2]);
    return [...range.getClientRects()].every(rect => Math.abs(rect.left - row.children[2].getBoundingClientRect().left) < 1)
      ? Math.round(row.children[2].getBoundingClientRect().left - row.getBoundingClientRect().left) : null;
  }));
  const [initial] = await profitOffsets();
  expect(initial).toBeGreaterThan(500);
  const profitsAt = x => expect.poll(profitOffsets).toEqual([x, x, x]);
  await profitsAt(initial);
  await dragBy(page, bar, 80);
  await expect.poll(offsets).toEqual([296, 296, 296]);
  await profitsAt(initial);
  await dragBy(page, profitBar, -100);
  await profitsAt(initial - 100);
  await expect.poll(offsets).toEqual([296, 296, 296]);
  await page.reload();
  await expect.poll(offsets).toEqual([296, 296, 296]);
  await profitsAt(initial - 100);
  await profitBar.press('ArrowRight');
  await profitsAt(initial - 92);
  await bar.press('ArrowLeft');
  await expect.poll(offsets).toEqual([288, 288, 288]);
  await bar.dblclick();
  await expect.poll(offsets).toEqual([216, 216, 216]);
  await profitsAt(initial - 92);
  await profitBar.dblclick();
  await profitsAt(initial);
  await list.locator('summary').last().click();
  await expect(list.getByText('増産効果').last()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(bar).toBeHidden();
  await expect(profitBar).toBeHidden();
  await expect.poll(offsets).toEqual([0, 0]);
  await expect(list.locator('summary').last().getByText('生産設備の稼働')).toBeVisible();
});
