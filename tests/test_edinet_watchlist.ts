import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { expected, legacy, people, report, v1, v2, windows } from "./edinet-fixture";
import { identify } from "../lib/edinet/model";

test(
  "v1 to v2 keeps existing ID, start, events and flags, adds exactly eight, persists removals through restart",
  { timeout: 60000 },
  async () => {
    let db = await legacy();
    const count = async (q: string) =>
      Number((await db.query<{ n: number }>("select count(*) as n from " + q)).rows[0].n);
    try {
      const [before] = await windows(db);
      await db.exec(
        "insert into auth.users values(gen_random_uuid()); insert into edinet_documents(doc,submitted,meta) values('S0000001',now(),'{}');",
      );
      await db.query(
        "insert into edinet_events(doc,investor,ticker,class,submitted,payload) values('S0000001',$1,'418A','株式',now(),'{}')",
        [before.identity_data.id],
      );
      await db.exec(
        "insert into edinet_flags select u.id,e.id,true,true from auth.users u cross join edinet_events e;",
      );
      await db.exec(v2);
      assert.equal(await count("edinet_seed_log where disposition='added'"), 8);
      assert.equal(await count("edinet_investors"), 9);
      const all = await people(db);
      assert.deepEqual(
        all.map((i) => i.name),
        expected,
      );
      assert.deepEqual(
        all.map((i) => i.code),
        ["E31109", ...Array(8).fill(null)],
      );
      assert.ok(all.every((i) => i.status === "active" && i.aliases.length === 0));
      const periods = await windows(db);
      assert.deepEqual(
        periods.find((p) => p.id === before.id),
        before,
      );
      assert.equal(
        await count("edinet_flags f join edinet_events e on f.event_id=e.id where is_read and is_starred"),
        1,
      );
      for (const [idx, person] of all.entries()) {
        const { cards } = report(periods, [person.name], idx + 1);
        assert.equal(cards.length, 1);
        assert.equal(cards[0].investor, person.id);
      }
      assert.equal(report(periods, expected.slice(0, 2), 15).cards.length, 2);
      for (const name of ["ヨシダ　トモヒロ", "ﾖｼﾀﾞ ﾄﾓﾋﾛ"])
        assert.equal(identify(all[3], { name, pct: null }), "氏名一致");
      assert.equal(identify(all[3], { name: "吉田知広", pct: null }), undefined);
      assert.equal(identify(all[8], { name: "外池　榮一郎", pct: null }), "氏名一致");
      await db.exec(
        "select edinet_manage(id,name,code,aliases,'paused') from edinet_investors where code='E31109'",
      );
      assert.deepEqual(
        report(await windows(db), expected.slice(0, 2), 16).cards.map((c) => c.name),
        ["重田康光"],
      );
      await db.exec(
        "select edinet_manage(id,name,code,aliases,'deleted') from edinet_investors where code='E31109'",
      );
      await db.exec(v1);
      await db.exec(v2);
      assert.equal(await count("edinet_investors where status<>'deleted'"), 8);
      await db.exec(
        "select edinet_manage(id,name,code,aliases,'deleted') from edinet_investors where status='active'",
      );
      const disk = await db.dumpDataDir();
      await db.close();
      db = new PGlite({ loadDataDir: disk });
      await db.exec(v1);
      await db.exec(v2);
      assert.equal(await count("edinet_investors where status<>'deleted'"), 0);
      assert.equal(await count("edinet_seed_log"), 9);
      assert.equal(await count("edinet_flags where is_read"), 1);
    } finally {
      await db.close();
    }
  },
);

test("mixed legacy settings preserve manual, paused, deleted, alias and unrelated investors", async () => {
  const db = await legacy();
  try {
    await db.exec("select edinet_manage(id,name,code,aliases,'deleted') from edinet_investors");
    await db.exec(
      "select edinet_manage(null,'重田　康光',null,'{}','paused');select edinet_manage(null,'岩崎泰次',null,'{}','active');select edinet_manage(null,'検証対象',null,'{}','active');select edinet_manage(null,'明示した別名',null,array['外池 榮一郎'],'active');",
    );
    const existing = (await db.query<{ id: string }>("select * from edinet_investors order by id")).rows;
    await db.exec(v2);
    await db.exec(v2);
    const all = (await db.query<{ id: string }>("select * from edinet_investors order by id")).rows;
    assert.equal(all.length, 10);
    assert.deepEqual(
      all.filter((i) => existing.some((o) => o.id === i.id)),
      existing,
    );
    assert.equal((await db.query("select * from edinet_seed_log where disposition='added'")).rows.length, 5);
    assert.equal((await db.query("select * from edinet_periods where until_at is null")).rows.length, 8);
  } finally {
    await db.close();
  }
});

test("a conflicting identity requires review, without replacing manual data", async () => {
  const db = await legacy();
  try {
    await db.exec("select edinet_manage(id,name,'E00001',aliases,'active') from edinet_investors");
    await db.exec(v2);
    assert.deepEqual(
      (await db.query("select disposition,investor from edinet_seed_log where seed_key='individual-001'"))
        .rows,
      [{ disposition: "review", investor: null }],
    );
    assert.equal(
      (await db.query<{ code: string }>("select code from edinet_investors where name='片山晃'")).rows[0].code,
      "E00001",
    );
  } finally {
    await db.close();
  }
});

test("burst across midnight, expired workers, and a pause between extraction and publication", async () => {
  const db = await legacy();
  try {
    await db.exec(v2);
    const claim = async () =>
      (await db.query<{ lease: string; revision: number }>("select * from edinet_claim(gen_random_uuid())")).rows[0];
    const worker = await claim();
    const periods = await windows(db);
    const { meta, snapshot, cards } = report(periods, expected.slice(0, 2), 1);
    const batch = Array.from({ length: 1201 }, (_, i) => ({
      doc: "S" + String(i + 1).padStart(7, "0"),
      submitted: i === 0 ? meta.submitted : i % 2 ? "2099-06-19T23:59:00+09:00" : "2099-06-20T00:01:00+09:00",
    }));
    for (let i = 0; i < batch.length; i += 200) {
      const params = [worker.lease, JSON.stringify(batch.slice(i, i + 200))];
      await db.query("select edinet_enqueue($1,$2)", params);
      await db.query("select edinet_enqueue($1,$2)", params);
    }
    const publish = (token: string, rev: number) =>
      db.query("select edinet_finish($1,$2,$3,'418A',$4,'done',null,$5)", [
        token, rev, meta.doc, JSON.stringify(snapshot), JSON.stringify(cards),
      ]);
    await db.exec("select edinet_manage(id,name,code,aliases,'paused') from edinet_investors where name='重田康光'");
    await assert.rejects(publish(worker.lease, worker.revision), /stale/);
    await db.exec("update edinet_monitor set expires=now()-interval '1 second'");
    const next = await claim();
    await assert.rejects(publish(worker.lease, next.revision), /stale/);
    await publish(next.lease, next.revision);
    assert.deepEqual((await db.query("select payload->>'name' as name from edinet_events")).rows, [{name:"片山晃"}]);
    assert.equal((await db.query<{ n: number }>(
      "select count(*)::int as n from edinet_documents where state='pending'"
    )).rows[0].n, 1200);
  } finally {
    await db.close();
  }
});
