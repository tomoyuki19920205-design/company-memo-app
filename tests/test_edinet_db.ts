import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const sql = readFileSync("migrations/20261230142800_edinet_investors.sql", "utf8");
test(
  "isolated PostgreSQL: seed once, locks, conflict handling, two matches, private flags, deletion and re-add",
  { timeout: 60000 },
  async () => {
    const db = new PGlite();
    const one = async (q: string, params: unknown[] = []) => (await db.query<any>(q, params)).rows[0];
    const count = async (t: string, where = "true") =>
      (await one("select count(*)::int as n from edinet_" + t + " where " + where)).n;
    try {
      await db.exec(
        "create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key);",
      );
      await db.exec(sql);
      assert.equal(await count("investors"), 1);
      const first = await one("select * from edinet_investors");
      assert.deepEqual([first.status, first.name, first.code], ["active", "片山晃", "E31109"]);
      for (const role of ["anon", "authenticated"]) {
        await db.exec("set role " + role);
        await assert.rejects(one("select * from edinet_events"), /permission denied/);
        await assert.rejects(one("select edinet_manage(null,'x',null,'{}','active')"), /permission denied/);
        await assert.rejects(one("update edinet_flags set is_read=true"), /permission denied/);
        await assert.rejects(one("select * from edinet_claim(gen_random_uuid())"), /permission denied/);
        await db.exec("reset role");
      }
      await db.exec("set role service_role");
      const save = async (id: string | null, name: string, status: string, code: string | null = null) =>
        (await one("select edinet_manage($1,$2,$3,'{}',$4) as id", [id, name, code, status])).id;
      await assert.rejects(save(null, "片山　晃", "active"), /duplicate/);
      const second = await save(null, "検証", "active");
      await save(second, "検証法人", "paused");
      assert.equal(await count("periods", "until_at is null"), 1);
      await save(second, "検証法人", "active");
      const periods = (await db.query<any>("select * from edinet_periods where until_at is null")).rows;
      const claims = await Promise.all([
        one("select * from edinet_claim(gen_random_uuid())"),
        one("select * from edinet_claim(gen_random_uuid())"),
      ]);
      assert.equal(claims.filter(Boolean).length, 1);
      const { lease, revision } = claims.find(Boolean);
      const docs = [
        { doc: "S0000001", submitted: "2099-01-01" },
        { doc: "S0000002", submitted: "2020-01-01" },
      ];
      const enqueue = () => one("select edinet_enqueue($1,$2)", [lease, JSON.stringify(docs)]);
      await enqueue();
      await enqueue();
      assert.equal(await count("documents"), 2);
      const finish = async (doc: string, rev = revision, hidden = false) =>
        one("select edinet_finish($1,$2,$3,'418A','{}',$4,null,$5)", [
          lease,
          rev,
          doc,
          hidden ? "hidden" : "done",
          JSON.stringify(
            hidden
              ? []
              : periods.map((p) => ({ doc, investor: p.investor, period: p.id, class: "株式", pct: "3.33" })),
          ),
        ]);
      await finish("S0000002");
      assert.equal(await count("events"), 0);
      await Promise.all([finish("S0000001"), finish("S0000001")]);
      assert.equal(await count("events", "visible"), 2);
      assert.equal(await count("documents", "state='done'"), 2);
      await enqueue();
      assert.equal(await count("documents", "state='done'"), 2);
      await db.exec("reset role; insert into auth.users values(gen_random_uuid()),(gen_random_uuid());");
      await one(
        "insert into edinet_flags(user_id,event_id,is_read) select u.id,e.id,true from auth.users u cross join edinet_events e limit 1",
      );
      await db.exec("set role service_role");
      await finish("S0000001", revision, true);
      assert.equal(await count("events", "visible"), 0);
      await finish("S0000001");
      assert.equal(await count("flags", "is_read"), 1);
      await save(first.id, first.name, "deleted", first.code);
      await save(second, "検証法人", "deleted");
      await assert.rejects(finish("S0000001"), /stale/);
      await db.exec("reset role");
      await db.exec(sql);
      assert.equal(await count("investors", "status='active'"), 0);
      assert.equal(await count("flags", "is_read"), 1);
      assert.equal(await save(null, first.name, "active"), first.id);
      assert.equal(await count("investors", "status='active' and code='E31109'"), 1);
    } finally {
      await db.close();
    }
  },
);
