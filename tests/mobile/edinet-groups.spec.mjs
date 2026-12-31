import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
test("18 targets, 20 identities and one shared two-holder card with facets", async ({ page }) => {
  test.setTimeout(60000);
  const { legacy, v2, windows, report } = await import("../edinet-fixture.ts");
  const db = await legacy();
  try {
    await db.exec(v2);
    await db.exec(readFileSync("migrations/20261231010409_edinet_group_alerts.sql", "utf8"));
    const people = (await db.query("select * from edinet_investors")).rows;
    const { cards } = report(
      await windows(db),
      ["ありあけキャピタル株式会社", "アリアケ・マスター・ファンド", "片山晃"],
      20,
    );
    const items = cards.map((payload, i) => ({
      id: "edinet:" + i,
      payload,
      ticker: "418A",
      company: "架空企業",
      submitted: new Date().toISOString(),
      detected: new Date().toISOString(),
      is_read: false,
      is_starred: false,
    }));
    expect(items).toHaveLength(2);
    await page.route("**/api/edinet*", (route) =>
      route.fulfill({
        json: route.request().url().includes("manage")
          ? { admin: true, people, health: { running: false, review: 0, pending: 0 } }
          : { items },
      }),
    );
    await page.goto("/?screen=tdnet");
    await page.getByRole("button", { name: "投資家管理" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("18対象 ・ 20名義を監視中");
    await dialog.getByLabel("登録済みの投資家を検索").fill("E38206");
    await expect(dialog).toContainText("アリアケ・マスター・ファンド");
    await dialog.getByRole("button", { name: "閉じる" }).click();
    for (const news of [false, true]) {
      if (news) await page.goto("/?screen=news");
      await expect(page.locator("[data-investor-id]")).toHaveCount(2);
      await page
        .getByRole("combobox", { name: news ? "種別" : "通知の分類", exact: true })
        .selectOption("investor");
      await page.getByLabel("投資家の区分").selectOption("activist");
      await page.getByLabel("投資家の優先度").selectOption("S");
      await page.getByLabel("投資家の条件").selectOption("mixed");
      const card = page.locator("[data-investor-id]");
      await expect(card).toHaveCount(1);
      await expect(card).toContainText("アリアケ・マスター・ファンド");
      await expect(card).toContainText("ありあけキャピタル株式会社");
      await expect(card).toContainText("個人＋アクティビスト");
      await page.getByLabel("投資家の優先度").selectOption("B");
      await expect(card).toHaveCount(0);
    }
  } finally {
    await db.close();
  }
});
