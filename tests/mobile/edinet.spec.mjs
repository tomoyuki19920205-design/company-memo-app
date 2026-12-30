import { test, expect } from "@playwright/test";

async function setup(page) {
  let people = [],
    active = true;
  const item = {
    id: "edinet:123",
    ticker: "418A",
    company: "検証株式会社",
    submitted: new Date().toISOString(),
    detected: new Date().toISOString(),
    is_read: false,
    is_starred: false,
    payload: {
      name: "検証 太郎",
      doc: "S0000001",
      kind: "major",
      title: "半期報告書",
      pct: "3.33",
      shares: "2000000",
      label: "大株主掲載",
      method: "氏名一致",
      rank: 3,
      date: "2026-09-30",
    },
  };
  await page.route("**/api/edinet*", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      const body = req.postDataJSON();
      if (body.action === "flag") item[body.field] = body.value;
      else people = body.status === "deleted" ? [] : [{ ...body, id: "test" }];
      return route.fulfill({ json: { ok: true } });
    }
    if (req.url().includes("manage"))
      return route.fulfill({
        json: { admin: true, people, health: { running: false, review: 0, pending: 1 } },
      });
    if (!active) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: { items: [item] } });
  });
  return {
    item,
    disconnect() {
      active = false;
    },
    connect() {
      active = true;
    },
  };
}
test("investor alert opens company on mobile, persists flags across NEWS and survives reconnect", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/?screen=tdnet&pinFixture=1");
  const card = page.locator('[data-investor-id="edinet:123"]');
  await expect(card).toContainText("3.33%");
  await expect(card.getByText("原文 ↗")).toHaveAttribute(
    "href",
    "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S0000001.pdf",
  );
  await page.getByRole("combobox", { name: "通知の分類" }).selectOption("investor");
  await expect(page.locator(".alert-card")).toHaveCount(0);
  await card.getByRole("button", { name: "スター" }).click();
  await expect(card.getByRole("button", { name: "スター" })).toHaveAttribute("aria-pressed", "true");
  await card.getByText("418A 検証株式会社").click();
  await expect(page.locator(".alerts-layout")).toHaveAttribute("data-mobile-pane", "company");
  await expect.poll(() => state.item.is_read).toBe(true);
  await page.goto("/?screen=news");
  await expect(card).toContainText("未読にする");
  await expect(card.getByRole("button", { name: "スター" })).toHaveAttribute("aria-pressed", "true");
  await expect(card.locator(".investor-company")).toHaveAttribute("href", "/?ticker=418A");
  await expect(page.locator(".news-card").first()).toBeVisible();
  state.disconnect();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("投資家通知を更新できませんでした")).toBeVisible();
  await expect(page.locator(".news-card").first()).toBeVisible();
  state.connect();
  state.item.payload.pct = "4.00";
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(card).toContainText("4.00%");
});
test("shared settings add, edit, pause, resume, delete and re-add", async ({ page }) => {
  await setup(page);
  await page.goto("/?screen=tdnet");
  const open = () => page.getByRole("button", { name: "投資家管理" }).click();
  const dialog = page.getByRole("dialog");
  const act = (name) => dialog.getByRole("button", { name, exact: true }).click();
  const input = dialog.getByLabel("氏名・法人名");
  await open();
  await input.fill("検証 太郎");
  await act("追加");
  await expect(dialog).toContainText("監視中");
  await page.reload();
  await open();
  await act("編集");
  await input.fill("検証 次郎");
  await act("変更を保存");
  await expect(dialog).toContainText("検証 次郎");
  await act("停止");
  await act("再開");
  page.once("dialog", (d) => d.accept());
  await act("削除");
  await expect(dialog).not.toContainText("検証 次郎");
  await input.fill("検証 次郎");
  await act("追加");
  await expect(dialog).toContainText("監視中");
});

test("nine DB registrations and nine synthetic annual reports are shared by alerts and NEWS", async ({
  page,
}) => {
  test.setTimeout(60000);
  const { expected, legacy, people, report, v2, windows } = await import("../edinet-fixture.ts");
  const db = await legacy();
  try {
    await db.exec(v2);
    const investors = await people(db);
    const periods = await windows(db);
    const { lease, revision } = (await db.query("select * from edinet_claim(gen_random_uuid())")).rows[0];
    for (const [index, name] of expected.entries()) {
      const { meta, snapshot, cards } = report(periods, [name], index + 1);
      await db.query("select edinet_enqueue($1,$2)", [lease, JSON.stringify([meta])]);
      await db.query("select edinet_finish($1,$2,$3,$4,$5,'done',null,$6)", [
        lease,
        revision,
        meta.doc,
        String(9000 + index),
        JSON.stringify(snapshot),
        JSON.stringify(cards),
      ]);
    }
    const items = (
      await db.query(
        "select 'edinet:'||id as id,ticker,submitted,detected,payload,false is_read,false is_starred,'架空企業' company from edinet_events where visible order by id",
      )
    ).rows;
    expect(items).toHaveLength(9);
    await page.route("**/api/edinet*", (route) =>
      route.fulfill({
        json: route.request().url().includes("manage")
          ? { people: investors, admin: true, health: { running: false, review: 0, pending: 0 } }
          : { items },
      }),
    );
    await page.goto("/?screen=tdnet");
    await page.getByRole("button", { name: "投資家管理" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/・ 監視中/)).toHaveCount(9);
    for (const name of expected) await expect(dialog).toContainText(name);
    await expect(dialog).toContainText("片山晃 E31109");
    await dialog.getByRole("button", { name: "閉じる" }).click();
    await page.getByRole("combobox", { name: "通知の分類" }).selectOption("investor");
    for (const item of items)
      await expect(page.locator('[data-investor-id="' + item.id + '"]')).toContainText(item.payload.name);
    await page.goto("/?screen=news");
    await expect(page.locator("[data-investor-id]")).toHaveCount(9);
    for (const item of items)
      await expect(page.locator('[data-investor-id="' + item.id + '"]')).toContainText(item.payload.name);
  } finally {
    await db.close();
  }
});
