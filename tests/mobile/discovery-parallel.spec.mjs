import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
test("保存した独自シナリオと反証を開き、計算した営業利益と根拠ページを照合",async({page})=>{
 const saved=process.env.DISCOVERY_PARALLEL_INPUT;
 const [deep]=saved?JSON.parse(readFileSync(saved,"utf8")):[{ticker:"100A",id:"x",lane:"deep",basis:"y",at_time:"2027-01-02",
   body:{status:"done",decision:"維持",price:"200",priceDay:"2027-01-01",risk:"固有の反証条件",
     evidence:[{url:"https://www2.jpx.co.jp/disc/100A0/140120260101123456.pdf",digest:"a".repeat(64),page:1,total:2,finding:"増益要因"}],
     model:{mode:"range",splitChecked:true,base:{sales:100,op:10,net:8,eps:8},scenarios:["弱気","基本","強気"].map(name=>({
       name,salesGrowth:0.1,margin:0.2,netRatio:0.7,shares:1,exit:10,payout:0.3,fcfMargin:null}))}}}];
 const {body:b,...entry}=deep;
 const t=entry.ticker;
 const row={ticker:t,stage:"継続監視",sector:"化学",tags:[],name:"検証対象",review_on:"2099-01-01",frozen:entry.at_time};
 await page.route("**/api/discovery**",r=>{
   const q=new URL(r.request().url()).searchParams,details=q.has("ticker");
   return r.fulfill({json:q.has("parallel")?(details?{history:[deep]}:{history:[{...entry,...b}],initial:[t],cards:{},cut:"2027-01-01"}):
     details?{versions:[{...row,body:row}],peers:[]}:{rows:[row],runs:[{state:"ok",stats:{total:1}}],notes:[]}});
 });
 await page.goto("/?screen=discovery");
 await page.getByRole("button",{name:"深掘り記録",exact:true}).click();
 await page.getByRole("button",{name:/根拠.*継続監視/}).click();
 for (const name of ["弱気","基本","強気"]) await expect(page.getByText(new RegExp(name+".*3年後")).first()).toBeVisible();
 const assumption=b.model.scenarios[1], profit=b.model.base.sales*(1+assumption.salesGrowth)*assumption.margin;
 await expect(page.getByText(/独自予想 1期後/).filter({visible:true})).toContainText(profit.toLocaleString("ja-JP",{maximumFractionDigits:2}));
 await expect(page.getByText("反証条件　"+b.risk)).toBeVisible();
 await expect(page.getByRole("link",{name:/原典 p\./}).first()).toHaveAttribute("href",/#page=\d+$/);
});
test("追加の集計が停止中でも既存の探索は検索できる",async({page})=>{
 await page.route("**/api/discovery**",r=>new URL(r.request().url()).searchParams.has("parallel")
   ? r.fulfill({status:503,json:{}})
   : r.fulfill({json:{rows:[{ticker:"100A",name:"表示継続",sector:"化学",tags:[],stage:"手掛かり"}],runs:[{state:"ok",stats:{total:1}}],notes:[]}}));
 await page.goto("/?screen=discovery");
 await expect(page.getByText(/再調査の集計を取得できません/)).toBeVisible();
 await page.getByLabel("検索",{exact:true}).fill("100A");
 await expect(page.getByRole("link",{name:/表示継続/})).toBeVisible();
});
test("再調査待ち・比較済みを絞り込み、旧仮説と比較先のページを表示",async({page})=>{
 const rows=["100A","100B"].map(ticker=>({ticker,name:"照合会社"+ticker,stage:"継続監視",tags:["経営転換"],sector:"化学",
  review_on:"2099-01-01",first_seen:"2026-11-01",frozen:"2027-01-01",
  facts:[{key:"ai-x",scope:"AI原典精読 2ページ",axis:"経営転換",change:"価格改定",sources:[]}]}));
 const e={ticker:"100A",id:"x",lane:"review",at_time:"2027-01-02",basis:"h"};
 const body={decision:"弱化",status:"done",delta:"数量減が単価上昇を相殺",risk:"反証条件を記録",due:"2099-01-01",
  evidence:[{url:"https://www2.jpx.co.jp/disc/100A0/140120260101123456.pdf",page:3,total:5,finding:"出荷量を確認",digest:"b".repeat(64)}]};
 await page.route("**/api/discovery**",r=>{
  const q=new URL(r.request().url()).searchParams,t=q.get("ticker");
  const json=q.has("parallel")?t?{history:[{...e,body}]}:{history:[{...e,...body}],initial:["100A","100B"],cards:{"100A":[3,1,{},1,1,1,null,true,1,false]},cut:"2027-01-01"}:
   t?{versions:rows.filter(x=>x.ticker===t).map(x=>({...x,body:x})),peers:[]}:{rows,runs:[{state:"ok",stats:{total:2}}],notes:[]};
  return r.fulfill({json});
 });
 await page.goto("/?screen=discovery");
 await expect(page.getByText(/既読の再調査.*1.*2社/)).toBeVisible();
 await page.getByRole("button",{name:"既読再調査待ち",exact:true}).click();
 await expect(page.getByRole("link",{name:/照合会社100B/})).toBeVisible();
 await expect(page.getByRole("link",{name:/照合会社100A/})).toHaveCount(0);
 await page.getByRole("button",{name:"再調査済み",exact:true}).click();
 await page.getByRole("button",{name:/根拠.*継続監視/}).click();
 await expect(page.getByText(/数量減が単価上昇を相殺/)).toBeVisible();
 await expect(page.getByRole("link",{name:/原典 p.3/})).toHaveAttribute("href",/#page=3$/);
});
