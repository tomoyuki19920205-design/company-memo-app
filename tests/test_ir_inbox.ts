import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {PGlite} from "@electric-sql/pglite";
test("Offline IR inbox proposal: append only, constrained payload, all-or-nothing quotas and owner access",async()=>{
 const pg=new PGlite();
 try{
  await pg.exec("create schema cv_discovery; create role anon; create role authenticated; create role service_role;");
  await pg.exec(fs.readFileSync("maintenance/ir-inbox-proposal.sql","utf8"));
  const sample=(i:number)=>({ticker:"100A",url:"https://example.co.jp/ir/1.pdf",pages:16,digest:i.toString(16).padStart(64,"0"),kind:"briefing",period:"2026-09"});
  const put=async(a:any[])=> (await pg.query<{n:number}>("select cv_discovery.import_ir_candidates_v1($1::jsonb) n",[JSON.stringify(a)])).rows[0].n;
  assert.equal(await put([sample(1),sample(1),sample(2)]),2);
  assert.equal(await put([sample(2)]),0);
  await assert.rejects(put([{...sample(3),text:"not allowed"}]));
  await assert.rejects(put([{...sample(3),pages:81}]));
  await assert.rejects(put(Array(26).fill(sample(3))));
  for(let i=3;i<=78;i+=25)assert.equal(await put(Array.from({length:Math.min(25,101-i)},(_,k)=>sample(i+k))),Math.min(25,101-i));
  await assert.rejects(put([sample(101)]));
  const perms=await pg.query(`select relrowsecurity as rls,
     has_table_privilege(rolname,'cv_discovery.ir_candidate_v1','SELECT,INSERT,UPDATE,DELETE') rw,
     has_function_privilege(rolname,'cv_discovery.import_ir_candidates_v1(jsonb)','execute') ex
     from pg_class cross join pg_roles where relname='ir_candidate_v1' and rolname in ('anon','authenticated','service_role')`);
  assert.deepEqual(perms.rows,Array(3).fill({rls:true,rw:false,ex:false}));
  assert.equal((await pg.query<{n:number}>("select count(*)::int n from cv_discovery.ir_candidate_v1")).rows[0].n,100);
 }finally{await pg.close()}
});
