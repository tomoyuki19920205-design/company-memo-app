import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

test("履歴・抽出・権限・差替え・同一入力・停止・成熟窓", async () => {
  const db = new PGlite();
  const rows = async (q) => (await db.query(q)).rows;
  try {
    await db.exec(
      `create role anon;create role authenticated;create role service_role;
 create schema catalyst_research;create schema auth;create schema tse33_delivery;
 create table auth.users(id uuid primary key);
 insert into auth.users values('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
 create function auth.uid() returns uuid language sql as $$select current_setting('app.id',true)::uuid$$;
 create function tse33_delivery.can_read() returns boolean language sql as $$select current_setting('app.allowed',true)='yes'$$;
 grant usage on schema auth,tse33_delivery to authenticated;
 ` + readFileSync("tests/fixtures/discovery-schema.sql", "utf8"),
    );
    await db.exec(readFileSync("supabase/migrations/20270101122723_viewer_discovery.sql", "utf8"));
    await db.exec(`insert into screener_metrics_current(ticker,company_name,price_as_of,latest_valid_price,calculated_at,fiscal_period_changed,operating_profit_yoy_acceleration_pp,sales_yoy_acceleration_pp)
 select ticker,'test',current_date,100,now(),false,11,2 from unnest(array['100A','100B','100C','100D']) ticker;
 insert into margin_trading_day(date) select current_date-i from generate_series(0,21) i;
 insert into market_data(ticker,date,open,close,adj_factor,volume) select ticker,date,100,100,1,100 from screener_metrics_current cross join margin_trading_day;
 insert into company_catalysts(ticker,event_key,title,sort_date,review_after,archived,checked_on)
 select ticker,'plant','増産',current_date,current_date+5,false,current_date from screener_metrics_current;`);
    const run = async () => {
      await rows("select cv_discovery.run()");
      const r = (await rows("select * from discovery_runs order by started desc limit 1"))[0];
      assert.equal(r.state, "ok", r.reason);
      return r.stats;
    };
    const initial = await run();
    assert.equal(initial.priority, 4);
    assert.equal(initial.notes, 3);
    await db.exec(
      "create table forecast_revision_events(ticker text, metric text, previous_value double precision, revised_value double precision,disclosed_at date,updated_at timestamptz, disclosure_id text,target_fiscal_year date,source text,is_split_only_change boolean)",
    );
    await db.exec(readFileSync("supabase/migrations/20270101124842_discovery_guidance.sql", "utf8"));
    assert.equal((await rows("select cv_discovery.capture_basis() as n"))[0].n, 4);
    assert.equal((await rows("select cv_discovery.capture_basis() as n"))[0].n, 0);
    assert.equal((await run()).changed, 0);
    await db.exec(readFileSync("tests/fixtures/discovery-runtime.sql", "utf8"));
    await db.exec("create view tdnet_events as select * from viewer_tdnet_events");
    await db.exec(readFileSync("supabase/migrations/20270101133818_discovery_runtime_v2.sql", "utf8"));
    const pulse = async () => (await rows("select cv_discovery.pulse(true) result"))[0].result;
    assert.equal(await pulse(), "disabled");
    await db.exec("update cv_discovery.control set scheduled=true,minute_utc=47");
    assert.equal(await pulse(), "ok");
    assert.equal(await pulse(), "rate limited");
    await db.exec("update cv_discovery.control set last_check=now()-interval '1 hour'");
    assert.equal(await pulse(), "ok");
    assert.equal((await rows("select * from discovery_research")).length, 4);
    const tick = (await rows("select * from discovery_runs where mode='scheduled'"))[0];
    assert.equal(tick.state, "ok", tick.reason);
    assert.equal(tick.stats.changed, 0);
    await db.exec(readFileSync("supabase/migrations/20270101134952_discovery_reader.sql", "utf8"));
    await db.exec(
      `insert into cv_discovery.documents(ticker,document_id,revision,url) select ticker,ticker,'first','https://www.release.tdnet.info/inbs/140120261126586801.pdf' from discovery_feed`,
    );
    const dispatch = async () => (await rows("select cv_discovery.dispatch() n"))[0].n;
    assert.equal(await dispatch(), 0);
    await db.exec("update cv_discovery.control set reader_enabled=true");
    assert.equal(await dispatch(), 3);
    assert.equal(await dispatch(), 0);
    assert.equal(
      (await rows("select has_table_privilege('authenticated','public.discovery_tickets','select') ok"))[0].ok,
      false,
    );
    await db.exec(
      `update discovery_tickets set finished=now(),result=jsonb_build_object('docs',(select jsonb_agg(jsonb_build_object('key',document_id,'revision',revision,'digest',repeat('b',64),'pages',array[1])) from cv_discovery.documents))`,
    );
    assert.equal((await rows("select cv_discovery.harvest() n"))[0].n, 3);
    assert.equal((await rows("select cv_discovery.harvest() n"))[0].n, 0);
    assert.equal((await rows("select * from discovery_research where reviewed is not null")).length, 3);
    for (let i = 0; i < 3; i++) {
      await db.exec(
        "insert into discovery_tickets(id,issued,expires,work) values(gen_random_uuid()::text,now()-interval '28 hours',now()-interval '50 minutes','{}')",
      );
    }
    await db.exec("update discovery_tickets set issued=now()-interval '2 days' where finished is not null");
    assert.equal(await dispatch(), 0);
    assert.equal((await rows("select reader_enabled e from cv_discovery.control"))[0].e, false);
    assert.equal((await rows("select (cv_discovery.claim(10,now()+interval '1 hour',1)).ticker t"))[0].t, null);
    const lease = (await rows("select * from cv_discovery.claim(90,now()+interval '1 hour',1)"))[0];
    assert.ok(lease.ticker);
    assert.notEqual(
      lease.ticker,
      (await rows("select * from cv_discovery.claim(90,now()+interval '1 hour',1)"))[0].ticker,
    );
    await db.exec("update company_catalysts set title='稼働' where ticker='100A'");
    assert.equal((await run()).changed, 1);
    assert.equal((await rows("select * from discovery_versions")).length, 5);
    assert.equal((await rows("select * from discovery_results")).length, 0);
    await db.exec(
      "update cv_discovery.events set detected=now()-interval '21 days';select cv_discovery.evaluate()",
    );
    assert.equal((await rows("select * from discovery_results where horizon=20 and lag=0")).length, 4);
    await db.exec(
      "create or replace function cv_discovery.dispatch() returns int language plpgsql as $$begin raise exception 'synthetic fault';end$$;",
    );
    for (let i = 0; i < 4; i++) {
      await db.exec("update cv_discovery.control set next_try=null,last_check=now()-interval '1 hour'");
      assert.match(await pulse(), /synthetic fault/);
      assert.equal(await pulse(), i === 3 ? "disabled" : "backoff");
    }
    assert.equal((await rows("select cv_discovery.run() as id"))[0].id, null);
    await db.exec("set role anon");
    await assert.rejects(rows("select * from discovery_feed"), /permission/);
    await db.exec("set role authenticated;set app.allowed='no'");
    assert.equal((await rows("select * from discovery_feed")).length, 0);
    await db.exec("set app.allowed='yes';set app.id='00000000-0000-0000-0000-000000000001'");
    assert.equal((await rows("select * from discovery_feed")).length, 4);
    await db.exec("insert into discovery_reads(note_id) values(1)");
    await assert.rejects(rows("update discovery_versions set stage='test'"), /permission/);
    await db.exec("set app.id='00000000-0000-0000-0000-000000000002'");
    assert.equal((await rows("select * from discovery_reads")).length, 0);
  } finally {
    await db.close();
  }
});
