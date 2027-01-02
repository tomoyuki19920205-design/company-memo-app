import {test} from "node:test";
import assert from "node:assert/strict";
import {analyze,transitions,type FocusReport} from "../lib/discovery/focus";
import seed from "../lib/discovery/priority-seed.json";
test("45 fixed identities, repeated labels, delayed and intrahour transitions",()=>{
 assert.equal(seed.length,45);assert.equal(new Set(seed.map(x=>x.ticker)).size,45);
 const stamp=(id:number,stage:string,m=1)=>({ticker:"001A",id,stage,frozen:"2027-01-03T00:0"+m+":00Z"});
 const rows=[stamp(5,"優先調査",2),stamp(2,"優先調査"),stamp(3,"優先調査"),stamp(4,"見送り"),stamp(5,"優先調査",2)];
 const a=transitions(seed,rows);
 assert.equal(a.events.length,47);assert.equal(a.unique,46);assert.equal(a.events.at(-1)?.reentry,true);
 assert.deepEqual(a,transitions(seed,rows.reverse()));
});
test("3 annual cases, required EPS and net income with dilution and distinct return definitions",()=>{
 const r:FocusReport={ticker:"100A",id:"one",at_time:"2027-01-03",lane:"deep",basis:"x",price:"100",priceDay:"2026-12-30",risk:"試験",next:"確認",due:"2027-03-20",
 evidence:["a","b"].map(x=>({page:1,total:1,url:"url",finding:"evidence",digest:x.repeat(64)})),
 status:"done",decision:"維持",model:{mode:"range",normalEPS:5,pegEligible:true,base:{sales:100,op:10,net:5,eps:5,ordinary:1,fcf:1},splitChecked:true,
 peer:"同業",rationale:"事業比較",timing:"1年",breakEven:"分岐",focus:{baseFY:"2026-03",guide:11,discount:.1,discountBasis:"test"},
 scenarios:["弱気","基本","強気"].map(name=>({name,salesGrowth:[.10,.1,.1],margin:.1,netRatio:.5,shares:[1,1,2],payout:.25,exit:10,fcfMargin:.1}))}};
 const a=analyze(r);assert.equal(a.complete,false);assert.deepEqual(a.periods,["2027-03","2028-03","2029-03"]);
 const x=a.rows[1].reverse.find(v=>v.h===3&&v.label==="想定PER")!;
 assert.equal(x.flat.eps,10);assert.equal(x.double.net,40);assert.equal(x.double.op,80);
 assert.ok(Math.abs(x.required!.eps-13.31)<1e-6);assert.ok(x.totalReturn!>x.priceReturn);
 assert.equal(a.rows[1].summary!.peg,null);
 r.model!.splitChecked=false;assert.equal(analyze(r).rows[0].reverse.length,0);
 r.model!.mode="threshold";assert.equal(analyze(r).complete,false);
});
