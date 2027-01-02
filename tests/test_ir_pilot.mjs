import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {PGlite} from "@electric-sql/pglite";
test("IR v2 exact manifest, import, permissions, reservation guards and save",async()=>{
 const db=new PGlite();
 const rows=async(q,...params)=>(await db.query(q,params)).rows;
 try{
 await db.exec(`create schema cv_discovery;create role anon;create role authenticated;create role service_role;
 create table cv_discovery.control(enabled boolean);insert into cv_discovery.control values(true);
 create table cv_discovery.ai_busy_v1(ticker text);
 create table public.discovery_feed(ticker text);
 insert into public.discovery_feed values('7259'),('6787'),('2207');
 create table public.discovery_parallel(kind text,at_time timestamptz,ticket uuid,ticker text);
 create table cv_discovery.documents(ticker text,document_id text,revision text,title text,url text,published timestamptz,detected timestamptz,captured timestamptz default now(),kind text,digest text,state text,coverage jsonb,primary key(ticker,document_id,revision));
 create table cv_discovery.ai_journal(ticket uuid,kind text,ticker text,document_id text,revision text,measured_remaining numeric,reset_at timestamptz,at_time timestamptz default now(),detail jsonb,unique(ticket,kind));
 create table public.discovery_facts(ticker text,case_key text,review_on date,payload jsonb);
 `);
 const source=fs.readFileSync("supabase/migrations/20270101145215_discovery_reading_queue.sql","utf8");
 const existing=source.match(/create function cv_discovery\.ai_store_v1\([\s\S]*?\$\$;/i);
 assert.ok(existing);
 await db.exec(existing[0]);
 await db.exec(fs.readFileSync('maintenance/ir-pilot-v2.sql','utf8'));
 const docs=JSON.parse(fs.readFileSync('scripts/ir-bulk/manifest.json','utf8')).map(({origin,...v})=>({...v,seen:new Date(v.seen).toISOString()}));
 const put=async a=>(await rows("select cv_discovery.ir_import_v2($1::jsonb) n",JSON.stringify(a)))[0].n;
 for(const bad of [{ticker:'0000'},{pages:81},{url:'https://wrong.co.jp/x.pdf'},{verified:true},{digest:'f'.repeat(64)}])await assert.rejects(put([docs[0],{...docs[1],...bad}]));
 await assert.rejects(put(Array(26).fill(docs[0])));
 assert.equal(await put(docs),3);assert.equal(await put(docs),0);
 const take=async(n)=>(await rows("select cv_discovery.ir_take_v2($1::numeric,now()+interval '1 hour',now(),now()) x",n))[0].x;
 assert.equal((await take(15)).state,'quota');
 const r=await take(80);assert.equal(r.ticker,'7259');assert.equal((await take(80)).state,'busy');
 const save=async obj=>(await rows("select cv_discovery.ir_store_v2($1::uuid,79,now()+interval '1 hour',now(),$2::jsonb) x",r.ticket,JSON.stringify(obj)))[0].x;
 const body={...docs[0],total:r.pages,revision:r.digest,axis:'事業監視',pages:Array.from({length:r.pages},(_,i)=>({page:i+1,finding:'test finding'}))};
 for(const k of ['analysis','before','change','path','risk','next','level','location'])body[k]='example field for local test';
 assert.equal(await save({...body,digest:'c'.repeat(64)}),'mismatch');
 await assert.rejects(save({...body,pages:body.pages.slice(1)}));
 assert.equal(await save(body),'read');assert.equal(await save(body),'already recorded');
 assert.equal((await rows("select count(*)::int n from public.discovery_facts"))[0].n,1);
 for(const role of ['anon','authenticated','service_role']){
 const [p]=await rows(`select has_table_privilege($1::name,'cv_discovery.ir_log_v2','select,insert,update,delete') t,has_table_privilege($1::name,'cv_discovery.ir_manifest_v2','select') v,exists(select from pg_proc where proname in ('ir_import_v2','ir_take_v2','ir_store_v2') and has_function_privilege($1::name,oid,'EXECUTE')) f`,role);
 assert.deepEqual(p,{t:false,v:false,f:false});
 }
 }finally{await db.close()}
});
