import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

test("探索の一覧から根拠・詳細を開き、再検索と列設定を保持", async ({ page }) => {
  const versions = process.env.DISCOVERY_TEST_INPUT
    ? JSON.parse(readFileSync(process.env.DISCOVERY_TEST_INPUT, "utf8"))
    : [
        {
          id: 1,
          ticker: "100A",
          body: {
            name: "検証株式会社",
            sector: "化学",
            price: 100,
            op: 25,
            sales: 1,
            r20: 4,
            base: 96,
            factor: 1,
            keys: ["a"],
          },
          stage: "優先調査",
          tags: ["複合条件"],
          review_on: "2027-01-10",
          first_seen: "2027-01-01",
          frozen: "2027-01-01",
        },
      ];
  const target = versions.find((v) => v.stage === "優先調査");
  await page.route("**/api/discovery**", async (r) => {
    const t = new URL(r.request().url()).searchParams.get("ticker");
    await r.fulfill({
      json: t
        ? { versions: versions.filter((v) => v.ticker === t), peers: [] }
        : {
            runs: [{ state: "ok", stats: { total: versions.length } }],
            notes: [],
            rows: versions.map((v) => ({ ...v, ...v.body })),
          },
    });
  });
  await page.goto("/?screen=discovery");
  await page.getByRole("button", { name: "複合条件", exact: true }).click();
  await page.getByLabel("検索", { exact: true }).fill(target.ticker);
  await page.getByRole("button", { name: /根拠.*優先調査/ }).click();
  await expect(page.getByText("判断根拠と算定表")).toBeVisible();
  if (target.body.facts) await expect(page.getByText(target.body.facts[0].risk, { exact: false })).toBeVisible();
  await expect(page.getByText("企業詳細・既存カタリストを開く")).toHaveAttribute(
    "href",
    "/?ticker=" + target.ticker,
  );
  await page.getByLabel("先頭列").selectOption("per");
  await page.reload();
  await expect(page.getByLabel("先頭列")).toHaveValue("per");
  await page.getByRole("button", { name: "未取得", exact: true }).click();
  await expect(page.locator("body")).not.toContainText("取得できません");
});
