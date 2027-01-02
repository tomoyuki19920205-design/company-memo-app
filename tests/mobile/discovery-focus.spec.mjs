import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
test("Priority cohorts reconcile all 45 independent of first read",async({page})=>{
 const seed=JSON.parse(readFileSync("lib/discovery/priority-seed.json","utf8"));
 const rows=seed.map(({ticker,company:name})=>({ticker,name,sector:"化学",tags:[],stage:"優先調査",review_on:"2099-01-01"}));
 const events=seed.map(x=>({...x,initial:true,reentry:false,frozen:"2027-01-02T06:39:30Z"}));
 events.push({...events[0],initial:false,reentry:true,id:50000});
 await page.route("**/api/discovery**",r=>{
  const q=new URL(r.request().url()).searchParams;
  return r.fulfill({json:q.has("focus")?{cut:"2027-01-03T09:00:00Z",events,verified:45,history:[],unique:45}:q.has("parallel")?{history:[],initial:[],cards:{},cut:"2027-01-01"}:{rows,runs:[{state:"ok",stats:{total:45}}],notes:[]}});
 });
 await page.goto("/?screen=discovery");
 await page.getByText("優先調査　初期45社と昇格企業を比較").click();
 await expect(page.getByText(/45社.*未着手 45/)).toBeVisible();
 await page.getByRole("button",{name:"再昇格",exact:true}).click();
 await expect(page.getByText(/1社.*未着手 1/)).toBeVisible();
 await expect(page.getByText(/判定版 4176 → 50000/)).toBeVisible();
});
