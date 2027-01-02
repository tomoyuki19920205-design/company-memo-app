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
    if (new URL(r.request().url()).searchParams.has("parallel"))
      return r.fulfill({json:{history:[],cards:{},initial:[],cut:"2027-01-01"}});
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

test("日次抽出と原典精読を区別し、精読した企業の反証を開ける", async ({ page }) => {
  const versions = process.env.DISCOVERY_AI_INPUT
    ? JSON.parse(readFileSync(process.env.DISCOVERY_AI_INPUT, "utf8"))
    : [
        {
          ticker: "100A",
          id: 2,
          tags: ["事業監視"],
          stage: "継続監視",
          review_on: "2027-02-01",
          frozen: "2027-01-01",
          first_seen: "2027-01-01",
          body: {
            sector: "化学",
            name: "実験会社",
            facts: [
              {
                key: "ai-case",
                scope: "AI原典精読 1ページ。検証用",
                change: "単価上昇を確認",
                risk: "需要減で相殺される可能性",
                sources: [],
              },
            ],
          },
        },
      ];
  const target = versions[0];
  const rows = [
    ...versions.map((v) => ({ ...v, ...v.body })),
    { ticker: "999A", name: "抽出のみ", stage: "未確認", scanned: 3, tags: [], sector: "化学" },
  ];
  await page.route("**/api/discovery**", async (r) => {
    const ticker = new URL(r.request().url()).searchParams.get("ticker");
    await r.fulfill({
      json: ticker
        ? { versions: versions.filter((v) => v.ticker === ticker), peers: [] }
        : { rows, runs: [{ state: "ok", stats: { total: rows.length } }], notes: [] },
    });
  });
  await page.goto("/?screen=discovery");
  await page.getByRole("button", { name: "AI精読あり", exact: true }).click();
  await expect(page.getByText("抽出のみ", { exact: true })).toHaveCount(0);
  await page.getByLabel("検索", { exact: true }).fill(target.ticker);
  await page.getByRole("button", { name: /根拠.*継続監視/ }).click();
  await expect(page.getByText(target.body.facts[0].risk, { exact: false })).toBeVisible();
  await expect(page.getByText(/AI原典精読/).first()).toBeVisible();
  await page.getByLabel("検索", { exact: true }).fill("");
  await page.getByRole("button", {name:"資料確認待ち", exact:true}).click();
  await expect(page.getByRole("link", {name:/999A.*抽出のみ/})).toBeVisible();
  await expect(page.getByRole("link", {name:new RegExp(target.ticker)})).toHaveCount(0);
});

test("日次の指標から関連事業に絞り込み、解除して全社に戻る", async ({page}) => {
  const rows = ["伸銅品","食品"].map((segment, i) => ({
    ticker: "900"+i, name: segment+"テスト", sector:"その他", segments:[segment], stage:"未確認", tags:[],
  }));
  await page.route("**/api/discovery**", r => r.fulfill({json:{
    rows, notes:[], runs:[{state:"ok",stats:{total:2}}],
    runtime:{state:"ok",stats:{profiles:2}},
    series:[{symbol:"WPU102502", source:"https://fred.stlouisfed.org/series/WPU102502"}],
  }}));
  await page.goto("/?screen=discovery");
  await page.getByText(/調査状況　基礎データ/).click();
  await page.getByRole("button",{name:/銅・黄銅の関連候補1社/}).click();
  await expect(page.getByRole("link",{name:/伸銅品テスト/})).toBeVisible();
  await expect(page.getByRole("link",{name:/食品テスト/})).toHaveCount(0);
  await page.getByRole("button",{name:/指標の絞り込みを解除/}).click();
  await expect(page.getByRole("link",{name:/食品テスト/})).toBeVisible();
});
