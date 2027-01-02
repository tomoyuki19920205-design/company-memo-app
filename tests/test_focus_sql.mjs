import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {PGlite} from "@electric-sql/pglite";
const src=f=>fs.readFileSync(f,"utf8");
const seed=JSON.parse(src("lib/discovery/priority-seed.json"));
test("immutable priority events, delayed transitions, unread and deep reservations, ACL and quota",async()=>{
 const db=new PGlite();
 const one=async(q,...p)=>(await db.query(q,p)).rows[0];
 try{
 await db.exec(`create schema cv_discovery;create role anon;create role authenticated;create role service_role;
 create schema tse33_delivery;create function tse33_delivery.can_read() returns boolean language sql as 'select false';
 create table cv_discovery.control(enabled boolean);insert into cv_discovery.control values(true);
 create table cv_discovery.ai_busy_v1(ticker text);
 create table public.discovery_versions(id bigint primary key,ticker text,stage text,frozen timestamptz);
 create table public.discovery_feed(ticker text,id bigint,body jsonb,stage text,tags text[],review_on date,audit text,first_seen timestamptz);
 create table public.discovery_research(ticker text,profile jsonb);
 create table public.discovery_basis(version_id bigint,inputs jsonb);
 create table cv_discovery.documents(ticker text,document_id text,revision text,title text,url text,published timestamptz,detected timestamptz,captured timestamptz default now(),kind text,digest text,state text,coverage jsonb,lease uuid,expires timestamptz,attempts int default 0,primary key(ticker,document_id,revision));
 create table public.discovery_facts(ticker text,case_key text,received timestamptz default now(),review_on date,payload jsonb);
 `);
 const ai=src("supabase/migrations/20270101145215_discovery_reading_queue.sql");
 await db.exec(ai.slice(0,ai.indexOf("create view cv_discovery.ai_busy"))+ai.slice(ai.indexOf("create view cv_discovery.ai_next")));
 await db.exec(src("supabase/migrations/20270102012655_discovery_parallel_v1.sql"));
 await db.exec(src("maintenance/ir-pilot-v2.sql"));
 await db.exec(src("maintenance/discovery-focus-v1.sql"));
 await db.exec(`insert into public.discovery_versions values ${seed.map(r=>"("+r.id+",'"+r.ticker+"','優先調査','2027-01-01')").join(",")};
 insert into public.discovery_feed select ticker,id,'{"name":"試験","price":500}'::jsonb,stage,'{}',current_date,null,frozen from public.discovery_versions;
 insert into public.discovery_parallel(lane,kind,ticket,basis,body)values('baseline','snapshot',gen_random_uuid(),'seed','{"initial":[],"t0":"2027-01-01"}');
 insert into cv_discovery.documents(ticker,document_id,revision,title,url,published,detected)
 select '4249','d'||k,'rev'||k,case when k=1 then '決算説明会資料' else '決算短信' end,'https://www.release.tdnet.info/inbs/14012026111157326'||k||'.pdf',now()-interval '1 day',now()-interval '1 day' from generate_series(1,2) k;
 `);
 assert.equal((await one("select count(*)::int n from cv_discovery.focus_events_v1")).n,45);
 for(const role of ["anon","authenticated","service_role"]){
 assert.equal((await one(`select has_function_privilege('${role}','cv_discovery.focus_start_v1(text,numeric,timestamptz,timestamptz,timestamptz)','execute') or has_table_privilege('${role}','cv_discovery.focus_pool_v1','select') a`)).a,false)}
 const take=(r=80,action="take")=>one("select cv_discovery.focus_start_v1($1,$2,now()+interval '1 hour',now(),now()-interval '1 minute') x",action,r).then(v=>v.x);
 assert.equal((await take(15)).state,"quota");
 assert.equal((await take(80,"plan")).next,"focus");
 const first=await take();assert.equal(first.ticker,"4249");assert.equal(first.document_id,"d1");
 assert.equal((await take()).state,"busy");
 const r={ticker:first.ticker,revision:first.revision,url:first.url,digest:"a".repeat(64),total:1,pages:[{page:1,finding:"test finding"}],axis:"事業監視"};
 for(const k of ["analysis","before","change","path","risk","next","level","location"])r[k]="example field for local test";
 assert.equal((await one("select cv_discovery.ai_store_v1($1,80,now()+interval '1 hour',now(),$2) x",first.ticket,JSON.stringify(r))).x,"read");
 await db.exec(`insert into public.discovery_versions values
 (5010,'4249','優先調査',now()-interval '4 minutes'),
 (5012,'4249','優先調査',now()-interval '2 minutes'),
 (5013,'4249','継続監視',now()-interval '1 minute'),
 (5014,'4249','優先調査',now()-interval '1 minute'),
 (5015,'000A','優先調査',now()-interval '1 minute'),
 (5016,'000A','見送り',now()-interval '30 seconds');
 insert into public.discovery_versions values (5011,'4249','見送り',now()-interval '3 minutes');`);
 assert.equal((await one("select count(*)::int n from cv_discovery.focus_events_v1")).n,48);
 assert.equal((await one("select count(*)::int n from cv_discovery.focus_pool_v1")).n,46);
 assert.equal((await take(18)).state,"quota");
 await db.exec("insert into public.discovery_versions values (5017,'4249','見送り',clock_timestamp()),(5018,'4249','優先調査',clock_timestamp())");
 const deep=(await one("select cv_discovery.focus_start_v1('take',80,now()+interval '1 hour',now(),now()) x")).x;
 assert.equal(deep.lane,"deep");assert.equal(deep.ticker,"4249");
 const evidence=[first.url,deep.documents[0].url].map((url,i)=>({digest:(i?"b":"a").repeat(64),url,total:1,page:1,finding:"test finding"}));
 const report={ticker:deep.ticker,status:"done",due:(await one("select (current_date+1)::text d")).d,decision:"維持",evidence,model:{mode:"threshold",rationale:"verified test example",peer:"test case",breakEven:"case 0001",timing:"year"}};
 for(const k of ["before","delta","risk","next","driver","uncertain","check"])report[k]="example for offline test";
 const finish=body=>one("select cv_discovery.focus_finish_v1($1,80,now()+interval '1 hour',now(),$2) x",deep.ticket,JSON.stringify(body)).then(x=>x.x);
 assert.equal(await finish({...report,evidence:[{...evidence[0],digest:"c".repeat(64)},evidence[1]]}),"revision");
 assert.equal(await finish(report),"done");assert.equal(await finish(report),"already recorded");
 await db.exec("insert into cv_discovery.ai_busy_v1 values('4249')");
 assert.equal((await one("select hold from cv_discovery.focus_pool_v1 where ticker='4249'")).hold,"競合");
 }catch(e){throw Error([e.message,e.where,e.detail,e.position].join(" "))}finally{await db.close()}
});
