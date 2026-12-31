import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { legacy, v2, windows, report } from "./edinet-fixture";
import {
  capture,
  derive,
  type Filing,
  type Period,
  type Holding,
  type Table,
  type Investor,
} from "../lib/edinet/model";
import { intention, levels, classify } from "../lib/edinet/signals";
import { offersFrom, official, reviseTob } from "../lib/edinet/tob";
import { change } from "../lib/edinet/server";
import { filterInvestors } from "../lib/edinet/feed";

const migration = readFileSync("migrations/20261231010409_edinet_group_alerts.sql", "utf8");
const names = ["a", "aa", "b", "p", "q"];
const periods: Period[] = names.map((name, i) => ({
  id: "p" + i,
  since: "2023-01-01",
  until_at: null,
  identity_data: {
    id: name,
    name,
    code: null,
    aliases: [],
    status: "active",
    category: i < 3 ? "activist" : "individual",
    target: i < 2 ? "A" : name,
    display: i < 2 ? "group A" : name,
  },
}));
const row = (name: string, pct = "5.01", purpose?: string) => ({ name, pct, purpose });
function filing(
  n: number,
  rows: Holding[],
  kind: Table["kind"] = "large",
  extra: Partial<Table> = {},
): Filing {
  const date = new Date(Date.UTC(2025, 0, n)).toISOString().slice(0, 10);
  const meta = {
    doc: "S" + String(n).padStart(7, "0"),
    title: kind,
    type: kind === "major" ? "120" : "350",
    form: "010000",
    submitted: date + "T04:00:00Z",
    hidden: false,
    xbrl: true,
    csv: true,
  };
  return {
    meta,
    snapshot: capture(
      { rows, date, kind, class: kind === "major" ? "株式" : "株券等", complete: kind === "major", ...extra },
      periods,
    ),
  };
}
const last = (...items: Filing[]) => derive(items, periods).at(-1)!;
test("①③ strict decimal thresholds and own report boundaries", () => {
  assert.deepEqual(levels("10.00", "9.99"), ["10%到達"]);
  assert.deepEqual(levels("10.00000001", "10.00"), ["10%突破"]);
  assert.deepEqual(levels("21"), []);
  assert.deepEqual(levels("9", "21"), []);
  const c = last(filing(1, [row("p", "9.80")]), filing(2, [row("p", "20.01")], "change"));
  assert.equal(c.labels?.length, 3);
  assert.match(last(filing(1, [row("a", "5.00")])).labels!.join(), /境界未確認/);
  assert.match(last(filing(1, [row("a")])).labels!.join(), /新規5%超/);
  assert.match(last(filing(1, [row("a", "4.99")], "change"), filing(2, [row("a")])).labels!.join(), /再突破/);
  assert.deepEqual(last(filing(1, [row("a", "20")], "major")).labels, []);
});
test("①③ joint composition must remain stable, two names are one card", () => {
  const joint = (n: number, total: string, composition = "xy") =>
    filing(n, [row("a", "2"), row("aa", "3")], n === 1 ? "large" : "change", {
      total,
      composition,
      reportingCode: "E12345",
    });
  const cards = derive([joint(1, "9.80"), joint(2, "10.01")], periods);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].members?.length, 2);
  assert.deepEqual(cards[1].labels, ["共同保有合計・10%突破"]);
  assert.equal(cards[1].previousTotal, "9.80");
  assert.ok(!cards[0].signals?.includes("multi"));
  assert.ok(last(joint(1, "9.80"), joint(2, "10.01", "xz")).scopeChanged);
  assert.deepEqual(last(joint(1, "9.80"), joint(2, "10.01", "xz")).labels, []);
});
test("② purpose comparison separates intent, qualification, negative, template and implementation", () => {
  const a = filing(1, [row("a", "8", "純投資")]);
  const b = filing(2, [row("a", "8", "重要提案行為等を行う意向です")], "change");
  assert.match(last(a, b).labels!.join(), /目的変更・提案意向/);
  assert.doesNotMatch(last(b).labels!.join(), /目的変更/);
  assert.equal(intention("重要提案行為等を行う予定はない"), undefined);
  assert.equal(intention("【重要提案行為等】"), undefined);
  assert.equal(intention("重要提案行為等を行う可能性がある"), "提案の可能性");
  assert.equal(intention("重要提案行為等を行った"), "提案実施");
  assert.equal(intention("重要提案行為等を行う予定はないが、可能性はある"), "要確認");
});
test("④⑤ both orders, simultaneous pairs, continuation, disappearance and reentry", () => {
  for (const [a, b] of [
    ["p", "a"],
    ["a", "p"],
    ["p", "q"],
    ["a", "b"],
  ]) {
    const x = filing(1, [row(a)]),
      y = filing(2, [row(b)]);
    const tag = a === "p" && b === "q" ? "individuals" : b === "b" ? "multi" : "mixed";
    assert.ok(last(y, x).signals?.includes(tag));
    const cont = last(x, y, filing(3, [row(b)], "change"));
    assert.equal(cont.peers?.length, 1);
    assert.ok(!cont.signals?.includes(tag));
    assert.ok(!last(x, filing(300, [row(b)])).signals?.includes(tag));
    assert.ok(last(x, y, filing(3, [row(b, "4")], "change"), filing(4, [row(b)])).signals?.includes(tag));
    y.meta.hidden = true;
    assert.equal(last(x, y).peers?.length, 0);
  }
  const both = filing(1, [row("a"), row("b"), row("p")], "major");
  const cards = derive([both], periods);
  assert.equal(cards.length, 3);
  assert.ok(cards.every((c) => c.peers?.length === 2));
  assert.equal(cards.filter((c) => c.signals?.includes("multi")).length, 2);
  assert.ok(
    last(both, filing(2, [row("a")], "major"), filing(3, [row("a"), row("p")], "major")).signals?.includes(
      "mixed",
    ),
  );
  const correction = filing(2, [row("p")], "major", { date: "2025-01-01" });
  correction.meta.parent = both.meta.doc;
  assert.equal(last(both, correction, filing(3, [row("q")], "major")).peers?.length, 0);
});
test("⑥ planned announcement, rival offers, same day, late evidence, unsafe and non-target URLs", () => {
  const example = (buyer: string, day: number, action: string) => ({
    ticker: "418A",
    company_name: "検証",
    headline: buyer + "による当社株式の公開買付け" + action + "に関するお知らせ",
    disclosed_at: "2025-01-0" + day + "T01:00:00Z",
    pdf_url: "https://www.release.tdnet.info/inbs/" + day + ".pdf",
  });
  const offers = offersFrom([
    example("買付者甲", 3, "開始"),
    example("買付者甲", 2, "開始予定"),
    example("買付者乙", 4, "開始"),
    example("買付者乙", 5, "撤回"),
  ]);
  assert.equal(offers.length, 2);
  assert.equal(offers[1].state, "撤回");
  assert.equal(classify(offers, "2025-01-01")[0].label, "TOB公表前");
  assert.equal(classify(offers, "2025-01-02")[0].label, "同日・前後不明");
  assert.equal(classify(offers, "2025-01-03")[0].label, "TOB公表後");
  assert.equal(classify(offers)[0].label, "判定保留");
  const c = last(filing(7, [row("a")], "large", { date: "2025-01-01" }));
  assert.deepEqual(c.tob, []);
  const update = reviseTob(c, offers, "2025-01-09");
  assert.equal(update.tob[0].label, "TOB公表前");
  assert.equal(update.tob[0].later, "2025-01-09");
  assert.deepEqual(update.initialTob, []);
  assert.equal(last(filing(2, [row("a")], "change")).entry, undefined);
  assert.equal(official("https://www.release.tdnet.info.evil.invalid/a.pdf"), undefined);
  assert.equal(
    offersFrom([{ ...example("買付者甲", 3, "開始"), headline: "自己株式の公開買付けの開始" }])[0].state,
    "自己株式",
  );
});
test("membership is time-bound, other categories are excluded and pre-registration history is silent", () => {
  const old = filing(1, [row("a")]),
    newcomer = filing(3, [row("p")]);
  const until_at = "2025-01-02T00:00:00Z";
  const moved = periods.map((p) => (p.identity_data.id === "a" ? { ...p, until_at } : p));
  moved.push({
    ...periods[0],
    id: "new",
    since: until_at,
    identity_data: { ...periods[0].identity_data, target: "B" },
  });
  assert.equal(derive([old, newcomer], moved).at(-1)?.peers?.length, 0);
  old.meta.historical = true;
  assert.equal(derive([old], periods).length, 0);
  assert.equal(derive([old, newcomer], periods, [], 1).at(-1)?.peers?.length, 0);
  const other = periods.map((p) => ({
    ...p,
    identity_data: { ...p.identity_data, category: "other" as const },
  }));
  assert.equal(derive([newcomer, old], other).at(-1)?.peers?.length, 0);
});
test("group write authorization and filtering by member, priority, category and condition", () => {
  const body = {
    action: "save",
    is_group: true,
    category: "activist",
    priority: "S",
    name: "例",
    aliases: [],
    status: "active",
  };
  assert.equal(change(body, { admin: false, id: "u" }), 403);
  assert.equal(change({ ...body, priority: "C" }, { admin: true, id: "u" }), 400);
  assert.equal(typeof change(body, { admin: true, id: "u" }), "object");
  const payload = { ...last(filing(1, [row("aa")])), priority: "S" as const };
  const feed = [
    {
      id: "event",
      payload,
      company: "会社",
      ticker: "418A",
      submitted: "",
      detected: "",
      is_read: false,
      is_starred: false,
    },
  ];
  assert.equal(
    filterInvestors(feed, "aa", "investor", { category: "activist", priority: "S", signal: "five" }).length,
    1,
  );
  assert.equal(filterInvestors(feed, "group A", "investor", { priority: "B" }).length, 0);
});
test(
  "v1 → v2 → groups, repeated seed, save, flags, reclassification, independent pause and restart",
  { timeout: 90000 },
  async () => {
    let db = await legacy();
    const count = async (q: string) =>
      Number((await db.query<{ n: number }>("select count(*) n from " + q)).rows[0].n);
    try {
      await db.exec(v2);
      const before = await windows(db);
      await db.exec(migration);
      await db.exec(migration);
      const all = (await windows(db)).filter((p) => !p.until_at);
      assert.equal(all.length, 20);
      assert.equal(new Set(all.map((p) => p.identity_data.target ?? p.identity_data.id)).size, 18);
      assert.equal(await count("edinet_seed_log where disposition='review'"), 0);
      assert.equal(await count("edinet_seed_log"), 29);
      for (const p of before)
        assert.deepEqual(
          all.find((i) => i.id === p.id),
          p,
        );
      for (const [k, n] of [
        ["S", 2],
        ["A", 3],
        ["B", 4],
      ])
        assert.equal(await count("edinet_investors where is_group and priority='" + k + "'"), n);
      for (const [i, p] of all.entries())
        assert.equal(report(all, [p.identity_data.name], i).cards.length, 1);
      for (const codes of [
        ["E38244", "E38206"],
        ["E34566", "E41402"],
      ]) {
        const members = all.filter((p) => codes.includes(p.identity_data.code!));
        const { cards } = report(
          all,
          members.map((m) => m.identity_data.name),
          1,
        );
        assert.equal(cards.length, 1);
        assert.equal(cards[0].members?.length, 2);
      }
      const { meta, snapshot, cards } = report(
        all,
        ["ありあけキャピタル株式会社", "アリアケ・マスター・ファンド"],
        2,
      );
      const { lease, revision } = (
        await db.query<{ lease: string; revision: number }>("select * from edinet_claim(gen_random_uuid())")
      ).rows[0];
      await db.query("select edinet_enqueue($1,$2)", [lease, JSON.stringify([meta])]);
      const finish = () =>
        db.query("select edinet_finish($1,$2,$3,'418A',$4,'done',null,$5)", [
          lease,
          revision,
          meta.doc,
          JSON.stringify(snapshot),
          JSON.stringify(cards),
        ]);
      await finish();
      await db.exec(
        "insert into auth.users values(gen_random_uuid());insert into edinet_flags select u.id,e.id,true,true from auth.users u cross join edinet_events e",
      );
      const read = async () =>
        (
          await db.query(
            "select e.id,detected,is_read,is_starred from edinet_events e join edinet_flags f on e.id=f.event_id where visible",
          )
        ).rows;
      const first = await read();
      assert.equal(first.length, 1);
      const pauseFeature = report(all, ["株式会社ストラテジックキャピタル", "片山晃"], 5);
      await db.query("select edinet_enqueue($1,$2)", [lease, JSON.stringify([pauseFeature.meta])]);
      await db.query("select edinet_finish($1,$2,$3,'123A',$4,'done',null,$5)", [
        lease,
        revision,
        pauseFeature.meta.doc,
        JSON.stringify(pauseFeature.snapshot),
        JSON.stringify(pauseFeature.cards.map((c) => ({ ...c, suspended: true }))),
      ]);
      assert.equal(
        await count("edinet_events where ticker='123A' and visible and payload->>'name'='片山晃'"),
        1,
      );
      assert.equal(await count("edinet_events where ticker='123A' and visible"), 1);
      await finish();
      await db.query(
        "select edinet_reclassify($1,(select jsonb_agg(jsonb_build_object('id',id,'tob',jsonb_build_array(jsonb_build_object('later','2026-12-01')),'signals',jsonb_build_array('tob'))) from edinet_events where ticker='418A'))",
        [lease],
      );
      assert.deepEqual(await read(), first);
      assert.equal(await count("edinet_events where payload->'tob'->0->>'later'='2026-12-01'"), 1);
      const save = (where: string, status: string) =>
        db.exec(
          "select edinet_save(id,name,code,aliases,'" +
            status +
            "',category,priority,group_id,is_group) from edinet_investors where " +
            where,
        );
      await save("code='E38244'", "paused");
      assert.equal(await count("edinet_periods where until_at is null"), 19);
      await save("name='ありあけキャピタル'", "paused");
      assert.equal(await count("edinet_periods where until_at is null"), 18);
      await save("name='ありあけキャピタル'", "active");
      assert.equal(await count("edinet_periods where until_at is null"), 19);
      await save("name='ありあけキャピタル'", "deleted");
      assert.equal(await count("edinet_investors where group_id is null and status='active'"), 17);
      const g = await db.query("select id from edinet_investors where name='ありあけキャピタル'");
      const again = await db.query(
        "select edinet_save(null,'ありあけキャピタル',null,'{}','active','activist','S',null,true) as id",
      );
      assert.deepEqual(g.rows, again.rows);
      await save("group_id is null and status='active'", "deleted");
      await assert.rejects(db.exec("set role authenticated;select * from edinet_investors"));
      await db.exec("reset role");
      const disk = await db.dumpDataDir();
      await db.close();
      db = new (await import("@electric-sql/pglite")).PGlite({ loadDataDir: disk });
      await db.exec(migration);
      assert.equal(await count("edinet_periods where until_at is null"), 0);
      assert.deepEqual(await read(), first);
    } finally {
      await db.close();
    }
  },
);
test("manual historical alias, paused and deleted registrations survive, code conflict held", async () => {
  const db = await legacy();
  try {
    await db.exec(v2);
    await db.exec(
      "select edinet_manage(null,'テスト名',null,array['Ariake Master Fund'],'paused');select edinet_manage(null,'別名','E34595','{}','active');select edinet_manage(id,name,code,aliases,'deleted') from edinet_investors where code='E34595';select edinet_manage(null,'UGSアセットマネジメント株式会社','E99999','{}','active')",
    );
    await db.exec(migration);
    const status = async (code: string) =>
      (await db.query<{ status: string }>("select status from edinet_investors where code=$1", [code]))
        .rows[0]?.status;
    assert.equal(await status("E38206"), "paused");
    assert.equal(await status("E34595"), "deleted");
    assert.equal(await status("E32101"), undefined);
    assert.equal((await db.query("select * from edinet_seed_log where disposition='review'")).rows.length, 1);
  } finally {
    await db.close();
  }
});
