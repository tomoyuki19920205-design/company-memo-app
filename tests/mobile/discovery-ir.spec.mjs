import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
test("IR comparison links the registered original without counting a detected deck as read",async({page})=>{
 const [m]=JSON.parse(readFileSync("lib/discovery/ir-selections.json","utf8"));
 const t=m.ticker;
 const fact={key:m.key,scope:"AI原典精読 "+m.total+"ページ",axis:"事業監視",ticker:t,change:"見通しを検証",risk:"反証条件を検証",next:"次回の計画",sources:[{url:m.url,at:"p.12 利益要因",date:"2026-04-28",title:"決算説明資料"}]};
 const row={ticker:t,stage:"継続監視",name:"対象会社",sector:"輸送用機器",tags:[],review_on:"2099-01-01",facts:[fact]};
 const financial=Array.from({length:8},(_,i)=>({ym:new Date(Date.UTC(2024,11+3*i,1)).toISOString().slice(0,7),sales:{cumulative:100},op:{cumulative:5,single:null}}));
 await page.route("**/api/discovery**",r=>{
  const q=new URL(r.request().url()).searchParams,detail=q.has("ticker");
  return r.fulfill({json:q.has("parallel")?detail?{history:[],financial,files:[{headline:"2027年3月期第2四半期決算説明資料",disclosed_at:"2026-11-01T00:00:00Z"}],cut:"2027-01-01"}:{initial:[],cards:{},history:[],cut:"2027-01-01"}:detail?{versions:[{...row,body:row}],peers:[]}:{runs:[{state:"ok",stats:{total:1}}],rows:[row],notes:[]}});
 });
 await page.goto("/?screen=discovery");
 await expect(page.getByText(/26頁精読・選別/).first()).toBeVisible();
 await page.getByRole("button",{name:/根拠.*継続監視/}).click();
 await expect(page.getByText(/累計実績 8\/8期.*説明資料の全頁記録 1\/8期/)).toBeVisible();
 await expect(page.getByText(/説明資料の原本取得 8\/8期/)).toBeVisible();
 await expect(page.getByText(/後日検証.*2,350億円から2,150億円/)).toBeVisible();
 await expect(page.getByRole("link",{name:/仮説の根拠 p.12/})).toHaveAttribute("href",m.url+"#page=12");
});
