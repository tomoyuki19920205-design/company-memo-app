// No production DB, raw documents, notifications, webhook or file output.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { legacy, v2, windows } from "../tests/edinet-fixture";
import { EdinetClient, SourceError } from "../lib/edinet/client";
import { capture, derive } from "../lib/edinet/model";

const examples = [
  ["2026-12-07", "S100ZLJ8", "E38244"],
  ["2022-11-17", "S100PNOC", "E38206"],
  ["2026-12-28", "S100ZR36", "E33309"],
  ["2025-08-07", "S100WGNO", "E34245"],
  ["2026-12-17", "S100ZONI", "E24872"],
  ["2026-12-03", "S100ZKI5", "E32101"],
  ["2026-01-22", "S100XGHJ", "E34566"],
  ["2026-12-23", "S100ZOWB", "E41402"],
  ["2022-11-17", "S100PLA9", "E27325"],
  ["2026-12-25", "S100ZPTV", "E34595"],
  ["2026-05-20", "S100Y53L", "E35450"],
  ["2026-05-11", "S100Y2FK", "E34245"],
];
async function replay() {
  const db = await legacy();
  try {
    await db.exec(v2);
    await db.exec(readFileSync("migrations/20261231010409_edinet_group_alerts.sql", "utf8"));
    const periods = (await windows(db))
      .filter((p) => !p.until_at)
      .map((p) => ({ ...p, since: "2020-01-01" }));
    const api = new EdinetClient();
    for (const [day, doc, code] of examples) {
      const meta = (await api.list(day)).find((m) => m.doc === doc && !m.hidden);
      assert.ok(meta && meta.filer === code);
      for (const format of ["1", "5"] as const) {
        if (format === "1" ? !meta.xbrl : !meta.csv) continue;
        try {
          const table = await api.table(meta, format);
          const cards = derive([{ meta, snapshot: capture(table, periods) }], periods);
          assert.equal(cards.length, 1);
          const card = cards[0];
          assert.ok(card.members);
          assert.ok(card.members.some((m) => m.code === code));
          if (doc === "S100PNOC") {
            assert.equal(card.total, "5.19");
            assert.equal(card.members.length, 2);
            assert.ok(!card.signals?.includes("multi"));
          }
          if (code === "E34245") {
            assert.equal(card.members.length, 1);
            assert.equal(table.security, doc === "S100WGNO" ? "1827" : "4417");
          }
          console.log(
            doc,
            format,
            table.security,
            card.members.map((m) => [m.code, m.pct, m.method]),
            card.total,
            card.signals,
          );
        } catch (e) {
          if (e instanceof SourceError && ["auth", "rate"].includes(e.kind)) throw e;
          console.error(doc, format, e instanceof SourceError ? e.kind : "mismatch");
          process.exitCode = 1;
        }
      }
    }
  } finally {
    await db.close();
  }
}
replay().catch((e) => {
  console.error(e instanceof SourceError ? e.kind : "incomplete");
  process.exitCode = 1;
});
