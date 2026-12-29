import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {growth,previousTarget,previousQuarter,latestForecast,latestReference,sortCalendarRows,resizeCalendar,relevantVersions,yearBefore,
  calendarForecasts,representativeForecast,forecastGrowth,forecastStatus,isNormalForecast} from "../lib/earnings-calendar";
import {readForecastIndex,readForecastListMeta,readSchedules} from "../lib/earnings-calendar-store";
import {daySchedules} from "../lib/earnings-schedules";
import {CalendarCompanyRow} from "../components/EarningsCalendar";
import {transformFinancialRows} from "../lib/financial-transform";
import EarningsReportMarkdown from "../components/EarningsReportMarkdown";
import TopNavigation from "../components/TopNavigation";
import type {ForecastVersion,CalendarRow} from "../types/earnings-calendar";

test("calendar growth keeps losses, zero and missing distinct",()=>{
  assert.equal(growth(120,100).rate,.2);
  assert.equal(growth(20,-10).label,"黒転");
  assert.equal(growth(-20,10).label,"赤転");
  assert.equal(growth(-5,-10).label,"赤縮");
  assert.equal(growth(-15,-10).label,"赤拡");
  assert.equal(growth(2,0).label,"—");
  assert.equal(growth(null,2).label,"—");
});
test("calendar target selects prior Q, including FY rollover",()=>{
  assert.deepEqual(previousTarget({fiscalYearEnd:"2027-07-31",quarter:1}),{fiscalYearEnd:"2026-07-31",quarter:4});
  assert.deepEqual(previousTarget({fiscalYearEnd:"2026-10-20",quarter:4}),{fiscalYearEnd:"2026-10-20",quarter:3});
  assert.equal(yearBefore("2025-02-28"),"2024-02-29");
  assert.equal(yearBefore("2024-02-29"),"2023-02-28");
});
const fixture=[
  {ticker:"1111",period:"2026-07-31",quarter:"FY",sales:1000,operating_profit:80},
  {ticker:"1111",period:"2026-07-31",quarter:"3Q",sales:700,operating_profit:50},
  {ticker:"1111",period:"2025-07-31",quarter:"FY",sales:800,operating_profit:60},
  {ticker:"1111",period:"2025-07-31",quarter:"3Q",sales:600,operating_profit:40},
].map(r=>({...r,gross_profit:null,source:"jquants",updated_at:""}));
const data=transformFinancialRows(fixture);
const meta=fixture.flatMap(r=>["sales","operating_profit"].map(metric=>({...r,metric,value:r[metric as "sales"|"operating_profit"],unit:"million_yen",accounting_scope:"consolidated",document_type:"JGAAP"})));
test("previous Q YoY uses standalone 300 vs 200, not FY 1000 vs 800",()=>{
  const p=previousQuarter(data,{fiscalYearEnd:"2027-07-31",quarter:1},"2026-12-04",null,meta);
  assert.equal(p.current?.revenue,300);assert.equal(p.previousYear?.revenue,200);
  assert.equal(p.revenueYoY.rate,.5);assert.equal(p.profitYoY.rate,.5);
});
test("unsafe units, scopes and absent Q comparisons are never filled",()=>{
  const target={fiscalYearEnd:"2027-07-31",quarter:1};
  const changed=meta.map((r,i)=>i===0?{...r,unit:"JPY"}:r);
  assert.equal(previousQuarter(data,target,"2026-12-04",null,changed).revenueYoY.label,"—");
  const scoped=meta.map((r,i)=>i===0?{...r,accounting_scope:"non_consolidated"}:r);
  assert.equal(previousQuarter(data,target,"2026-12-04",null,scoped).revenueYoY.label,"—");
  assert.equal(previousQuarter(data.slice(0,2),target,"2026-12-04",null,meta).revenueYoY.label,"—");
  assert.equal(previousQuarter(data,target,"2026-12-04").revenueYoY.label,"—");
});
const normalVersion=(id:string,asOf:string,preAnnouncement=true):ForecastVersion=>({id,asOf,savedAt:asOf,valid:true,preAnnouncement,reviewExecuted:true,reviewPassed:true,quality:"条件付き",eligibility:{policyVersion:1,normal:true,structure:true,dataComplete:true,machinePassed:true,reviewPassed:true,reasons:[]},code:"1873",companyName:'試験会社',version:'test',revenue:100,operatingProfit:10,revenueYoY:growth(100,90),profitYoY:growth(10,9),announcementDate:"2026-12-04",target:{fiscalYearEnd:"2027-04-30",quarter:2}});
test("calendar default version excludes later post-announcement analyses",()=>{
  const v=normalVersion;
  const versions=[v("before","2026-11-17T17:09:00+09:00"),v("after","2026-12-05T17:09:00+09:00",false)];
  assert.equal(latestForecast(versions)?.id,"before");assert.equal(latestForecast([versions[1]]),null);
  assert.equal(relevantVersions(versions,"1873","2026-12-05").length,0);
});

test("missing monthly evidence and unresolved independent review cannot become normal defaults",()=>{
  const v=normalVersion('reference','2026-12-02T13:48:36+09:00');
  assert.equal(latestForecast([v])?.id,"reference");
  assert.equal(latestForecast([{...v,eligibility:{...v.eligibility!,normal:false,dataComplete:false,reasons:['重要月次未反映']}}]),null);
  assert.equal(latestForecast([{...v,reviewPassed:false}]),null);
  assert.equal(latestForecast([{...v,quality:'要修正'}]),null);
  assert.equal(latestForecast([{...v,eligibility:undefined}]),null);
  const older={...v,id:'older',savedAt:'2026-12-02T10:00:00+09:00'};
  assert.equal(latestForecast([older,{...v,reviewPassed:false}])?.id,'older');
  assert.equal(latestForecast([{...older,reviewPassed:false},{...v,reviewPassed:false}]),null);
  assert.equal(latestReference([{...older,reviewPassed:false},{...v,reviewPassed:false}])?.id,'reference');
});
test("reviewed scope change vetoes YoY without replacing the Viewer numbers",()=>{
 const p=previousQuarter(data,{fiscalYearEnd:"2027-07-31",quarter:1},"2026-12-04",null,meta,[
  {fiscalYearEnd:"2026-07-31",quarter:4,scope:"連結",accountingBasis:"日本基準",unit:"百万円",sourceIds:["S1"]},
  {fiscalYearEnd:"2025-07-31",quarter:4,scope:"単体",accountingBasis:"日本基準",unit:"百万円",sourceIds:["S2"]}]);
 assert.equal(p.revenueYoY.label,"—");assert.equal(p.current?.revenue,300);assert.equal(p.profitYoY.label,"—");
});

test("policy v2 requires a finite final consolidated profit despite review labels",()=>{
 const v=normalVersion('v2','2026-12-03T08:58:42+09:00');
 const complete:ForecastVersion={...v,eligibility:{...v.eligibility!,policyVersion:2,numericComplete:true}};
 assert.equal(latestForecast([complete])?.id,'v2');
 assert.equal(latestForecast([{...complete,operatingProfit:null}]),null);
 assert.equal(latestForecast([{...complete,operatingProfit:NaN}]),null);
 assert.equal(latestForecast([{...complete,eligibility:{...complete.eligibility!,numericComplete:false,monthlyState:'consolidation_pending'}}]),null);
});
test("sort retains missing forecasts at end and preserves company tie order",()=>{
  const rows=[{code:"1112",forecast:null},{code:"1113",forecast:{revenue:120,revenueYoY:{rate:.2}}},{code:"1111",forecast:{revenue:110,revenueYoY:{rate:.1}}}] as CalendarRow[];
  assert.deepEqual(sortCalendarRows(rows,"forecastRevenue",false).map(r=>r.code),["1113","1111","1112"]);
  assert.deepEqual(sortCalendarRows(rows,"forecastRevenue",true).map(r=>r.code),["1111","1113","1112"]);
});
const day={code:"1873",companyName:"試験会社",date:"2026-12-04",status:"exchange" as const,
  target:{fiscalYearEnd:"2027-04-30",quarter:2},source:"",updatedAt:""};
function renderRow(versions:ForecastVersion[]) {
  const {forecast,referenceForecast}=calendarForecasts(versions,day);
  const previous=previousQuarter([],day.target,day.date);
  const forecastMeta={id:(forecast??referenceForecast)?.id??"",classification:"",previousRevenue:90,previousProfit:9};
  const row={...day,forecast,referenceForecast,forecastMeta,previous,financialsAvailable:false,referenceCount:versions.length};
  return renderToStaticMarkup(<CalendarCompanyRow row={row} selected top={0} onSelect={()=>{}}/>);
}
test("calendar shows base YoY beside quality and independent review without changing adoption",()=>{
  const approved=normalVersion("ok","2026-11-17");
  for(const [quality,label,normal] of [
    ["検証済み","検証済み",true],["条件付き","条件付き",true],["検証未了","未検収・参考",false],
    ["未検収","未検収・参考",false],["検収未了","未検収・参考",false],["要修正","要修正・参考",false],
    ["保留","保留・参考",false],["条件付き","条件付き・参考",false],["条件付き参考","条件付き参考",false],
    ["未知","状態未確認・参考",false],
  ] as const){
    const v={...approved,quality,reviewPassed:normal,eligibility:{...approved.eligibility!,normal,reviewPassed:normal}};
    const before=structuredClone(v);
    const html=renderRow([v]);
    assert.ok(html.includes(label));assert.match(html,/取引所届出/);
    assert.match(html,/>\+11\.1%<.*>\+11\.1%</);
    assert.ok(html.includes(normal?"レビュー通過":"レビュー未通過"));
    assert.equal(!!calendarForecasts([v],day).forecast,normal);
    assert.equal(isNormalForecast(v),normal);assert.deepEqual(v,before);
  }
  assert.match(renderRow([]),/>未予測</);
  assert.match(renderRow([{...approved,reviewExecuted:false,reviewPassed:false,quality:"保留"}]),/レビュー未実施/);
});
test("one representative wins across metrics and status, independent of manual versions",()=>{
  const original=normalVersion("original","2026-11-17");
  const next={...original,id:"next",quality:"要修正",reviewPassed:false,asOf:"2026-11-19",operatingProfit:null,
    revenue:150,revenueYoY:growth(150,100)};
  const others=[{...next,id:"other",code:"9999"},{...next,id:"otherQ",target:{...next.target,quarter:1}},
    {...next,id:"otherYear",target:{...next.target,fiscalYearEnd:"2028-04-30"}}];
  const reports=calendarForecasts([original,next,...others],day);
  assert.deepEqual(reports.versions.map(v=>v.id),["original","next"]);
  assert.equal(representativeForecast(reports)?.id,"original");
  assert.equal(reports.referenceForecast,null);
  const older={...original,reviewPassed:false};
  const rows=[older,next,...others];
  assert.equal(calendarForecasts(rows,day).forecast,null);
  const html=renderRow(rows);
  assert.match(html,/data-forecast-id="next"/);
  assert.match(html,/>\+50\.0%<.*>未算定</);
  assert.match(html,/>要修正・参考</);
  assert.doesNotMatch(html,/11\.1%|参考版あり/);
  assert.equal(representativeForecast(calendarForecasts(rows,{...day,financialLinkStatus:"hold"})),null);
  assert.equal(forecastStatus({...next,preAnnouncement:false}).reference,true);
});
test("missing centers and comparables, losses and zero do not become rates or borrow the other metric",()=>{
  const v=normalVersion("test","2026-11-17");
  assert.match(renderRow([{...v,revenue:null}]),/>未算定<.*>\+11\.1%</);
  for(const [now,prior,label] of [[30,null,"比較不能"],[30,0,"比較不能"],[30,-1,"黒転"],[-1,30,"赤転"],
    [-1,-2,"赤縮"],[-3,-2,"赤拡"],[-2,-2,"赤字横ばい"],[NaN,2,"未算定"]] as const) {
    const result=forecastGrowth({...v,operatingProfit:now,profitYoY:growth(now,prior)},"operatingProfit");
    assert.equal(result.label,label);assert.equal(result.rate,null);
  }
  assert.equal(forecastGrowth({...v,revenueYoY:{...v.revenueYoY,rate:Infinity}},"revenue").label,"比較不能");
  const rows=[.04,null,.2,-.4].map((rate,i)=>({code:String(i),forecast:null,referenceForecast:{...v,
    operatingProfit:rate===null?2:100*(1+rate),profitYoY:rate===null?growth(2,-1):{...v.profitYoY,rate,label:"0%"}}})) as CalendarRow[];
  assert.deepEqual(sortCalendarRows(rows,"forecastProfit",false).map(r=>r.code),["2","0","3","1"]);
  assert.deepEqual(sortCalendarRows(rows,"forecastProfit",true).map(r=>r.code),["3","0","2","1"]);
});
test("1383 uses the saved review version in both the list and the default report",async()=>{
  const schedule=daySchedules(await readSchedules(),"2026-12-15").find(s=>s.code==="1383")!;
  const reports=calendarForecasts(await readForecastIndex(),schedule);
  const v=representativeForecast(reports)!;
  assert.equal(reports.forecast,null);
  assert.match(v.id,/^1383-9999e1ac/);
  assert.equal(forecastStatus(v).label,"要修正・参考");
  assert.equal(forecastGrowth(v,"revenue").label,"+5.8%");
  assert.equal(forecastGrowth(v,"operatingProfit").label,"+14.0%");
  const meta=await readForecastListMeta(v);
  assert.equal(meta?.id,v.id);
  assert.match(forecastGrowth(v,"revenue",meta).note,/2,505\.683 → 中心 2,649\.91/);
  assert.match(forecastGrowth(v,"operatingProfit",meta).note,/187\.608 → 中心 213\.92/);
});
test("saved classification is independent of hold and review status",async()=>{
  const schedule=daySchedules(await readSchedules(),"2027-01-14").find(s=>s.code==="1419")!;
  const v=representativeForecast(calendarForecasts((await readForecastIndex()).filter(v=>v.id==="1419-dd2f64a3e5f8d5b6ff592663b4905ae61974fa43265753beceb29f50b1f96aaf"),schedule))!;
  const meta=await readForecastListMeta(v);
  assert.equal(meta?.classification,"条件付き参考試算");
  assert.deepEqual(forecastStatus(v,meta?.classification),{label:"保留・条件付き参考",review:"レビュー未通過",reference:true});
  assert.match(forecastStatus(v,null).label,/状態未確認/);
  assert.equal(forecastGrowth(v,"revenue").label,"+3.6%");
});
test("two splitters clamp neighbors without collapsing the third pane",()=>{
  const resized=resizeCalendar([.38,.34,.28],0,1);
  assert.equal(resized[2],.28);assert.ok(resized[1]>=.1699);assert.ok(Math.abs(resized.reduce((a,b)=>a+b)-1)<1e-9);
});
test("Markdown blocks raw HTML, script URLs, file links and tracking images",()=>{
  const html=renderToStaticMarkup(<EarningsReportMarkdown markdown={'# Report\n<script>alert(1)</script>\n\n[unsafe](javascript:alert) [local](file:///C:/secret) [source](https://example.com/ir)\n\n![tracker](https://example.com/pixel)\n\n|metric|value|\n|---|---|\n|sales|123|'}/>);
  assert.doesNotMatch(html,/<script|javascript:|file:\/\/|<img/);
  assert.match(html,/rel="noopener noreferrer"/);assert.match(html,/ec-table-scroll/);assert.match(html,/123/);
});
test("versioned artifacts keep exact source rates and distinguish completed reviews",async()=>{
  const index=JSON.parse(readFileSync("server-data/earnings-calendar/index.json","utf8")) as ForecastVersion[];
  const schedule=JSON.parse(readFileSync("server-data/earnings-calendar/schedules.json","utf8"));
  const original=index.filter(v=>v.version.startsWith('20261204_asof20261117_1709_quality_v2'));
  assert.equal(original.length,12);assert.ok(original.every(v=>v.reviewExecuted));
  const originalCodes=new Set(original.map(v=>v.code));
  const twelve=schedule.filter((r:any)=>r.date==="2026-12-04"&&originalCodes.has(r.code));assert.equal(twelve.length,12);
  assert.ok(twelve.every((r:any)=>r.status==="unconfirmed"));
  for(const v of index){
    const d=JSON.parse(readFileSync(`server-data/earnings-calendar/details/${v.id}.json`,"utf8"));
    assert.equal(v.revenue,d.result.scenarios.base.revenue);
    assert.equal(v.operatingProfit,d.result.scenarios.base.operating_profit);
    assert.equal(v.id,d.id);assert.equal(v.code,d.result.code);assert.equal(v.quality,d.quality);
    const period=d.result.period;
    assert.equal(v.target.fiscalYearEnd,period.fiscal_year_end);assert.equal(v.target.quarter,period.quarter);
    assert.match(d.result.target_period,/単独$/);
    // Actual date windows matter when a fiscal calendar changed (215A, 4735).
    const prior=d.result.historicals.filter((h:Record<string,unknown>)=>
      h.period_start===yearBefore(period.start) && h.period_end===yearBefore(period.end)
      && h.scope===period.scope && h.accounting_basis===period.accounting_basis && h.unit===period.unit);
    const meta=await readForecastListMeta(v);
    assert.equal(meta?.id,v.id);
    for(const [metric,key] of [["revenue","revenue"],["operatingProfit","operating_profit"]] as const) {
      const displayed=forecastGrowth(v,metric,meta);
      if(v[metric]===null){assert.equal(displayed.label,"未算定");continue;}
      const values=prior.filter((h:Record<string,unknown>)=>Number.isFinite(h[key]));
      if(!values.length){assert.equal(displayed.label,"比較不能",v.id);continue;}
      assert.equal(values.length,1,v.id);
      const actual=values[0][key];
      const comparison=metric==="revenue"?meta?.previousRevenue:meta?.previousProfit;
      assert.ok(comparison!=null && Math.abs(actual-comparison)<1e-8,v.id);
      const expected=growth(v[metric],actual);
      assert.equal(displayed.label,actual===0?"比較不能":expected.label,v.id);
      assert.equal(displayed.tone,expected.tone,v.id);
      if(expected.rate===null)assert.equal(displayed.rate,null);
      else assert.ok(displayed.rate!==null && Math.abs(displayed.rate-expected.rate)<1e-9,v.id);
    }
    if(v.revenueYoY.rate!==null)assert.equal(v.revenueYoY.rate,d.result.comparisons.yoy.revenue.rate);
    if(v.profitYoY.rate!==null)assert.equal(v.profitYoY.rate,d.result.comparisons.yoy.operating_profit.rate);
    assert.ok(d.markdown.length>1000);
    assert.equal(v.reviewExecuted,Boolean(d.review.executed));
    if(v.reviewExecuted && d.reviewMarkdown.length<=1000) {
      // Concise final decisions bind both reviews to the model and report.
      assert.match(d.reviewMarkdown,/独立レビュー/);
      assert.ok(d.reviewMarkdown.includes(v.code));
      assert.equal(d.review.passed,v.reviewPassed);
      for(const key of ["initialReviewSha256","focusedReviewSha256","modelSha256","reportSha256"])
        assert.match(d.review.review_provenance[key],/^[a-f0-9]{64}$/);
    }
    else if(v.reviewExecuted)assert.ok(d.reviewMarkdown.length>1000);
    else if(d.result.forecast_classification==="posthoc_verification") {
      assert.equal(v.preAnnouncement,false);
      assert.match(d.reviewMarkdown,/"newIndependentAiReviewExecuted": false/);
    } else assert.match(d.reviewMarkdown,/未作成/);
  }
});
test("calendar API authenticates before reading private forecasts",()=>{
  const route=readFileSync("app/api/earnings-calendar/route.ts","utf8");
  assert.ok(route.indexOf("auth.getUser()")<route.indexOf("const schedules=await readSchedules()"));
  assert.match(route,/401/);assert.match(route,/private, no-store/);
  assert.doesNotMatch(route,/SERVICE_ROLE|NODE_ENV|bypass/i);
});
test('schedule-only company ignores unsupported PL period labels without breaking the day',()=>{
 const malformed=[{...data[0],quarter:'TTM'}, {...data[0],period:'2026.07',quarter:'1Q'}];
 const p=previousQuarter([...data,...malformed],null,'2026-11-13',null,meta);
 assert.equal(p.target?.fiscalYearEnd,'2026-07-31');assert.equal(p.target?.quarter,4);
 assert.equal(p.current?.revenue,300);assert.ok(p.notes.some(n=>n.includes('除外')));
});
test("calendar navigation follows margin and is uniquely active",()=>{
 const html=renderToStaticMarkup(<TopNavigation active="calendar"/>);
 assert.equal((html.match(/aria-current="page"/g)??[]).length,1);
 assert.ok(html.indexOf('/earnings-calendar')>html.indexOf('/margin-interest'));
 const anchor=html.match(/<a[^>]*href="\/earnings-calendar"[^>]*>/)?.[0]??"";
 assert.match(anchor,/aria-current="page"/);
});
test("revised display keeps the adopted version and rejects wrong identities and periods",()=>{
  const normal=normalVersion("normal","2026-11-20T00:00:00+09:00");
  const revised:ForecastVersion={...normalVersion("new","2026-11-21T00:00:00+09:00"),
    savedReference:true,reviewPassed:false,revenue:123,revised:{method:"v4e",period:"2027-04-30期 Q2単独",
    halfYear:false,verdict:"要確認",profitMetric:"営業利益",dateOnly:false}};
  const day={...normal,date:normal.announcementDate,status:"exchange" as const,source:"test",updatedAt:normal.asOf};
  const reports=calendarForecasts([normal,revised],day);
  assert.equal(reports.forecast?.id,normal.id);
  assert.equal(representativeForecast(reports)?.id,revised.id);
  assert.equal(reports.versions.length,2);
  assert.equal(isNormalForecast(revised),false);
  assert.equal(forecastStatus(revised).review,"レビュー要確認");
  for(const other of [{companyName:"別企業"},{target:null},{target:{...day.target,quarter:3}},{date:"2026-11-21"}]){
    assert.equal(representativeForecast(calendarForecasts([revised],{...day,...other})),null);
  }
  const newer=normalVersion("next","2026-11-22T00:00:00+09:00");
  assert.equal(representativeForecast(calendarForecasts([revised,newer],day))?.id,newer.id);
  const half={...revised,revised:{...revised.revised!,dateOnly:true,halfYear:true,period:"2026-11-30期 半期"}};
  assert.equal(representativeForecast(calendarForecasts([half],day)),null);
  assert.equal(representativeForecast(calendarForecasts([half],{...day,target:null}))?.id,half.id);
  assert.match(forecastGrowth(half,"revenue").note,/半期/);
});
