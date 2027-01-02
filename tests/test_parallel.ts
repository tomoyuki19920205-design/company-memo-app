import test from "node:test";
import assert from "node:assert/strict";
import { forecasts, alerts, progress, type Model, type Parallel, type RecordBody } from "../lib/discovery/parallel";
import type { Fact } from "../lib/discovery/research";
import { category,fiscalMonth,quarterGrid,monthOffset } from "../lib/discovery/periods";
test("公表日と決算対象期、変則決算、訂正、検知前・未公表を分離",()=>{
  const headline="2026年３月期 第３四半期決算短信";
  assert.equal(fiscalMonth(headline),"2025-12");
  assert.equal(fiscalMonth("変則決算 "+headline),null);
  assert.equal(fiscalMonth("（訂正）"+headline),null);
  assert.equal(category("代表取締役異動"),"change");
  const doc={headline,disclosed_at:"2026-02-12T15:00:00+09:00",pdf_url:"140120260211123456.pdf"};
  const grid=quarterGrid("2027-01-01","2026-12",[
    doc,doc,{...doc,headline:"訂正 "+headline},
    {...doc,headline:"2026年3月期決算短信",disclosed_at:"2027-02-05"},
    {...doc,headline:"未検知",detected_at:"2027-01-04"},
  ],Date.parse("2027-01-02"));
  assert.equal(grid.length,8);
  assert.equal(grid[4].announced.length,2);
  assert.equal(grid[3].related.length,1);
  assert.equal(grid[4].related.length,0);
  assert.equal(monthOffset("2026-03",-3),"2025-12");
});

const model:Model={mode:"range",splitChecked:true,pegEligible:true,normalEPS:9,rationale:"試算",peer:"同業",timing:"翌期",breakEven:"固定費",
  base:{sales:100,op:10,net:10,eps:10,ordinary:3,fcf:7},
  scenarios:["弱気","基本","強気"].map(name=>({name,salesGrowth:0.1,margin:0.1,netRatio:1,shares:1,payout:0.5,exit:11,fcfMargin:0.06}))};
const report:RecordBody={model,price:"110",priceDay:"2027-01-01",status:"done",decision:"強化"};
test("3期の独自予想、1期先PERとPEGの百分率、普通配当と各年の増益を照合",()=>{
  const r=forecasts(report)[1];
  assert.ok(Math.abs(r.peg!-1)<1e-8);
  assert.ok(Math.abs(r.normal!-110/9)<1e-8);
  assert.ok(r.income&&r.epsOK&&r.covered);
  assert.ok(r.valuation!.totalPct!>r.valuation!.pricePct);
  assert.equal(forecasts(report,{yield:0.06,growth:0.1})[1].income,false);
  const cases=structuredClone(model);
  cases.scenarios![1].salesGrowth=[0.4,0.09,0.4];
  assert.equal(forecasts({...report,model:cases})[1].income,false);
  cases.scenarios![1].payout=null;
  const unknown=forecasts({...report,model:cases})[1];
  assert.equal(unknown.valuation?.totalPct,null);
  assert.equal(unknown.covered,null);
  assert.equal(unknown.income,false);
});
test("分割未照合、赤字、非正成長、一時益、未確認の株数は保留",()=>{
  const calc=(m:Partial<Model>)=>forecasts({...report,model:{...model,...m}});
  assert.equal(calc({splitChecked:false})[0].valuation,null);
  assert.equal(calc({splitChecked:false})[0].peg,null);
  assert.equal(calc({base:{...model.base!,eps:-1}})[0].peg,null);
  assert.equal(calc({base:{...model.base!,eps:20}})[0].peg,null);
  assert.equal(calc({pegEligible:false})[0].peg,null);
  assert.equal(calc({scenarios:model.scenarios!.map(a=>({...a,shares:null}))}).length,0);
  assert.equal(calc({mode:"threshold"}).length,0);
});
test("短文の人事開示だけではL3にならない。補完待ち、読戻し、期限後、旧版と重複通知",()=>{
  const d:Parallel={initial:["100A"],captured:"2027-01-01",cut:"2027-01-01",cards:{"100A":[8,0,{},1,1,1,null,true,0,false]},history:[]};
  const row={ticker:"100A",tags:[],stage:"手掛かり",facts:[{scope:"AI原典精読 1ページ",key:"ai-1",axis:"事業監視"} as Fact]};
  const check=(day="2027-01-02")=>progress([row],d,day).get("100A")!;
  assert.ok(check().tabs.includes("1〜2ページのみ"));
  assert.ok(check().tabs.includes("比較資料不足"));
  assert.equal(check().levels[2],"未着手");
  assert.equal(check().deep,false);
  d.history.push({id:"1",lane:"review",ticker:"100A",basis:"v1",at_time:"2027-01-01",status:"補完待ち"});
  assert.equal(check().state,"補完待ち");
  d.history.unshift({id:"2",lane:"deep",ticker:"100A",basis:"v1",at_time:"2027-01-02",due:"2027-01-05",...report});
  assert.equal(check().state,"再調査済み");
  assert.equal(check().levels[2],"部分確認");
  d.cards["100A"][1]=8;
  d.cards["100A"][6]="2026-12";
  assert.equal(check().levels[2],"部分確認");
  d.history[0].comparedMonths=Array.from({length:8},(_,i)=>monthOffset("2026-12",-3*i));
  assert.equal(check().levels[2],"完了");
  assert.equal(check().levels[5],"進行中");
  assert.equal(check("2027-01-06").state,"要再検証");
  assert.equal(alerts([...d.history,...d.history]).length,1);
  assert.equal(alerts([{...d.history[0],decision:"維持"}]).length,0);
  d.history.unshift({...d.history[0],basis:"v2",id:"3",status:"一部確認"});
  assert.equal(check().state,"要再検証");
});
