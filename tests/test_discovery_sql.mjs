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
    await db.exec(`begin;create table catalyst_research.v21_runs(ticker text,state text,expires timestamptz);
      insert into cv_discovery.documents(ticker,document_id,revision,title,url,published,detected)
      select ticker,ticker||'-ai','r1','中期経営計画','https://www.release.tdnet.info/inbs/140120261126586801.pdf',now(),now() from discovery_feed;
      insert into catalyst_research.v21_runs values('100A','working',now()+interval '10 minutes');`);
    const sqlReader = readFileSync("supabase/migrations/20270101145215_discovery_reading_queue.sql", "utf8");
    assert.doesNotMatch(sqlReader, /\b(delete|truncate|drop|update|alter|replace|revoke|grant)\b/i);
    await db.exec(sqlReader);
    const take = async (pct, when = "now()") =>
      (
        await rows(
          `select cv_discovery.ai_take_v1(${pct},date_trunc('day',now())+interval '2 days',${when}) result`,
        )
      )[0].result;
    for (const low of [10, 15, "null"]) assert.equal((await take(low)).state, "quota");
    assert.equal((await take(90, "now()-interval '5 minutes'")).state, "quota");
    const pick = await take(90);
    assert.equal(pick.state, "start");
    assert.notEqual(pick.ticker, "100A");
    assert.equal((await take(90)).state, "busy");
    const save = async (t, report) =>
      (
        await rows(
          `select cv_discovery.ai_store_v1('${t}',90,date_trunc('day',now())+interval '2 days',now(),$x$${JSON.stringify(report)}$x$::jsonb) s`,
        )
      )[0].s;
    const report = {
      ticker: pick.ticker,
      revision: "r1",
      digest: "a".repeat(64),
      url: pick.url,
      total: 1,
      pages: [{ page: 1, finding: "事業方針を検討中" }],
      axis: "事業監視",
      level: "検討中",
      location: "p.1",
      analysis: "転換強度や配当方針について追加の証拠が必要です",
      before: "変更前の条件と実績",
      change: "条件の変更を今期検討",
      path: "数量改善で販売増加",
      risk: "需要未達なら稼働不足",
      next: "次の決算で数量を点検",
    };
    await db.exec("savepoint invalid_read");
    await assert.rejects(save(pick.ticket, { ...report, total: 2 }), /coverage/);
    await db.exec("rollback to invalid_read");
    assert.equal(await save(pick.ticket, report), "read");
    assert.equal(await save(pick.ticket, report), "already recorded");
    assert.equal((await rows("select * from discovery_facts")).length, 1);
    assert.equal(
      (
        await rows(
          `select cv_discovery.ai_meter_v1('${pick.ticket}',89,date_trunc('day',now())+interval '2 days',clock_timestamp()) s`,
        )
      )[0].s,
      "metered",
    );
    const next = await take(89);
    assert.notEqual(pick.ticker, next.ticker);
    await db.exec(
      `insert into catalyst_research.v21_runs values('${next.ticker}','working',now()+interval '10 minutes')`,
    );
    assert.equal(await save(next.ticket, report), "同一銘柄の先行調査あり");
    assert.equal((await rows("select * from discovery_facts")).length, 1);
    await db.exec("savepoint parallel_test");
    const sqlParallel = readFileSync("supabase/migrations/20270102012655_discovery_parallel_v1.sql", "utf8");
    assert.doesNotMatch(sqlParallel, /\b(delete|truncate|drop|update|replace|definer)\b/i);
    await db.exec(sqlParallel);
    const start = async (lane,pct=90) => (await rows(
      `select cv_discovery.parallel_start_v1('${lane}',${pct},now()+interval '2 days',now(),now()) r`))[0].r;
    // The old read precedes the simulated new scheduler invocation (isolated, rolled back).
    await db.exec("update discovery_facts set received=now()-interval '1 second'; update cv_discovery.ai_journal set at_time=now()-interval '1 second'; update cv_discovery.documents set captured=now()-interval '2 seconds'");
    const finish = async (ticket, body) => (await rows(
      `select cv_discovery.parallel_finish_v1('${ticket}',90,now()+interval '2 days',now(),$x$${JSON.stringify(body)}$x$) r`))[0].r;
    assert.equal((await start("source")).state,"disabled");
    assert.equal((await start("baseline")).initial.length,1);
    assert.equal((await start("baseline")).state,"exists");
    assert.equal((await start("summary")).state,"summary");
    assert.equal((await start("review",15)).state,"quota");
    assert.equal((await start("plan")).state,"plan");
    const crew = await start("review");
    assert.equal(crew.ticker,pick.ticker, JSON.stringify(crew));
    assert.equal((await start("deep")).state,"busy");
    assert.equal(await finish(crew.ticket,{ticker:crew.ticker,status:"done",evidence:[]}),"comparison");
    await db.exec("savepoint simulation");
    await db.exec("rollback to parallel_test");
    await db.exec(sqlParallel);
    await db.exec(`update discovery_facts set received=now()-interval '2 days',payload=payload||'{"axis":"経営転換"}'::jsonb;
      update cv_discovery.ai_journal set at_time=now()-interval '2 days';
      insert into cv_discovery.documents(ticker,document_id,revision,title,published,detected,captured,url)
      values('${pick.ticker}','other','r2','2026年3月期 第２四半期決算短信',now()-interval '1 month',now(),now(),'https://www.release.tdnet.info/inbs/140120260101123456.pdf')`);
    await start("baseline");
    const deep = await start("deep");
    assert.equal(deep.ticker,pick.ticker);
    const proof = {url:pick.url,digest:"a".repeat(64),page:1,total:1,finding:"当時の会社資料を再確認"};
    const review = {ticker:deep.ticker,status:"done",decision:"判断保留",due:new Date(Date.now()+86400000).toISOString().slice(0,10),
      before:"従来の商品方針",delta:"新方針の検証中",risk:"新製品の需要不足",next:"次期の数量を点検",driver:"顧客数と契約単価",
      uncertain:"取引数量未確認",check:"比較年度を確認",
      evidence:[proof,{...proof,url:"https://www.release.tdnet.info/inbs/140120260101123456.pdf",digest:"b".repeat(64)}],
      model:{mode:"threshold",rationale:"現段階では前提条件を特定できない",breakEven:"増分費用を粗利率で割る",peer:"同業他社",timing:"来期の予想"}};
    assert.equal(await finish(deep.ticket,{...review,evidence:[proof,proof]}),"distinct");
    assert.equal(await finish(deep.ticket,{...review,evidence:[{...proof,digest:"c".repeat(64)},review.evidence[1]]}),"revision");
    assert.equal(await finish(deep.ticket,review),"done");
    assert.equal(await finish(deep.ticket,review),"already recorded");
    assert.equal((await rows("select progress from cv_discovery.parallel_targets_v1"))[0].progress,"再調査済み");
    assert.equal((await rows("select fiscal::text from cv_discovery.parallel_docs_v1 where document_id='other'"))[0].fiscal,"2025-09-01");
    await db.exec("rollback to parallel_test");
    await db.exec(sqlParallel);
    await db.exec("update discovery_facts set received=now()-interval '1 second'; update cv_discovery.ai_journal set at_time=now()-interval '1 second'");
    await start("baseline");
    const retry = await start("review");
    const pending = {ticker:crew.ticker,status:"補完待ち",reason:"比較資料がないため補完待ち"};
    assert.equal(await finish(retry.ticket,pending),"補完待ち");
    assert.equal(await finish(retry.ticket,pending),"already recorded");
    assert.equal((await rows("select progress from cv_discovery.parallel_targets_v1"))[0].progress,"補完待ち");
    const src = await start("source");
    assert.equal(src.state,"start");
    assert.equal(await finish(src.ticket,{ticker:src.ticker,status:"done",docs:[{},{},{}]}),"limit");
    const ref = {ticker:src.ticker,status:"done",docs:[{url:"https://www2.jpx.co.jp/disc/"+src.ticker+"0/140120260101123456.pdf",
      day:new Date(Date.now()-86400000*20).toISOString().slice(0,10),total:9,issuer:src.ticker,
      company:src.company,digest:"c".repeat(64),bytes:2048,title:"通期決算短信",verified:true}]};
    assert.equal(await finish(src.ticket,ref),"done");
    assert.equal((await start("source")).state,"paced");
    assert.equal((await rows("select has_table_privilege('anon','public.discovery_parallel','select') ok"))[0].ok,false);
    assert.equal((await rows("select has_table_privilege('authenticated','public.discovery_parallel','insert') ok"))[0].ok,false);
    await db.exec("set local role authenticated; set local app.allowed='no'");
    assert.equal((await rows("select * from public.discovery_parallel")).length,0);
    await db.exec("set local app.allowed='yes'");
    assert.equal((await rows("select * from public.discovery_parallel where kind='start'")).length,0);
    assert.equal((await rows("select * from public.discovery_parallel where kind='result'")).length,2);
    await db.exec("reset role; rollback to parallel_test");
    await db.exec("rollback");
    await db.exec(readFileSync("supabase/migrations/20270101134952_discovery_reader.sql", "utf8"));
    await db.exec(readFileSync("supabase/migrations/20270101141406_discovery_followup.sql", "utf8"));
    assert.equal(
      (await rows("select * from cv_discovery.quarter_review_v1 where coverage='公開有無不明'")).length,
      52,
    );
    await db.exec(
      "insert into cv_discovery.observations(version_id,quarter_count,due) select version_id,2,current_date from cv_discovery.events limit 1 on conflict do nothing",
    );
    assert.equal(
      (await rows("select status from cv_discovery.review_due_v1 where due=current_date"))[0].status,
      "原典照合待ち",
    );
    assert.equal((await rows("select * from cv_discovery.observations where checked is not null")).length, 0);
    await assert.rejects(rows("update cv_discovery.review_due_v1 set earnings='test'"), /cannot update/);
    await assert.rejects(rows("delete from cv_discovery.quarter_review_v1"), /cannot delete/);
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
    const preservation = readFileSync("maintenance/discovery-retention-proposal.sql", "utf8");
    assert.doesNotMatch(preservation, /\b(?:delete|truncate|cascade|drop\s+(?:table|function|view|schema))\b/i);
    const before = await rows("select id,ticker,body from discovery_versions order by id");
    await db.exec(preservation);
    assert.deepEqual(await rows("select id,ticker,body from discovery_versions order by id"), before);
    // Ephemeral DB only. Simulate departure, repeated scan, re-entry and an aged position.
    await db.exec("update screener_metrics_current set calculated_at=now()+interval '2 days' where ticker='100D'");
    await rows("select cv_discovery.run()");
    assert.equal((await rows("select * from discovery_feed")).length, 4);
    assert.equal((await rows("select * from cv_discovery.retirements")).length, 0);
    await db.exec(`alter table screener_metrics_current rename to mock_universe;
      create view screener_metrics_current as select * from mock_universe where calculated_at<=now();
      update mock_universe set batch_id='complete';
      insert into screener_batches(batch_id,expected_row_count) values('complete',3);
      update cv_discovery.control set next_try=null`);
    await run();
    assert.equal((await rows("select * from discovery_feed")).length, 3);
    assert.equal((await rows("select * from discovery_current")).length, 4);
    await run();
    assert.equal((await rows("select * from cv_discovery.retirements")).length, 1);
    await db.exec(
      "update mock_universe set calculated_at=now() where ticker='100D'; update screener_batches set expected_row_count=4",
    );
    await run();
    assert.equal((await rows("select * from discovery_feed")).length, 4);
    assert.deepEqual(await rows("select id,ticker,body from discovery_versions order by id limit 5"), before);
    assert.equal((await rows("select * from discovery_notes")).length, 3);
    await db.exec(
      `update cv_discovery.events set visible=((select max(date) from market_data)-1+time '23:59:59') at time zone 'Asia/Tokyo';
       insert into cv_discovery.holdings(ticker,qty,start_day,age) values('100D',1,current_date-200,119)`,
    );
    await rows("select cv_discovery.account()");
    assert.equal((await rows("select * from cv_discovery.exits")).length, 1);
    assert.equal((await rows("select * from cv_discovery.holdings where closed_on is not null")).length, 1);
    await rows("select cv_discovery.account()");
    assert.equal((await rows("select * from cv_discovery.exits")).length, 1);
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
