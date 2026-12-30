import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { extract } from "../lib/edinet/extract";
import { capture, derive, type Investor, type Period, type Meta } from "../lib/edinet/model";

export const v1 = readFileSync("migrations/20261230142800_edinet_investors.sql", "utf8");
export const v2 = readFileSync("migrations/20261230144654_edinet_watchlist_v2.sql", "utf8");
export const expected = [
  "片山晃",
  "重田康光",
  "岩崎泰次",
  "ヨシダトモヒロ",
  "清原達郎",
  "大田宜明",
  "新海秀治",
  "若杉精三郎",
  "外池榮一郎",
];
export async function legacy() {
  const db = new PGlite();
  await db.exec(
    "create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key);",
  );
  await db.exec(v1);
  return db;
}
export async function people(db: PGlite) {
  return (
    await db.query<Investor>(
      "select i.* from edinet_investors i join edinet_seed_log s on s.investor=i.id order by seed_key",
    )
  ).rows;
}
export async function windows(db: PGlite) {
  return (await db.query<Period>("select id, since::text,until_at::text,identity_data from edinet_periods"))
    .rows;
}
export function report(periods: Period[], names: string[], index: number) {
  const meta: Meta = {
    doc: "S" + String(index).padStart(7, "0"),
    type: "120",
    form: "030000",
    end: "2099-03-31",
    submitted: "2099-06-20T04:00:00Z",
    title: "検証用有価証券報告書",
    csv: false,
    xbrl: true,
    hidden: false,
  };
  const table = extract(
    names.flatMap((value, n) => {
      const context = "CurrentYearInstant_No" + (n + 1) + "MajorShareholdersMember";
      return [
        { context, key: "NameMajorShareholders", value },
        { context, key: "ShareholdingRatio", value: "0.0234", unit: "pure" },
        { context, key: "NumberOfSharesHeld", value: "10000", unit: "shares" },
      ];
    }),
    meta,
  );
  const snapshot = capture(
    table,
    periods.filter((p) => !p.until_at),
  );
  return { meta, snapshot, cards: derive([{ meta, snapshot }], periods) };
}
