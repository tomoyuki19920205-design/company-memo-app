import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {calendarForecasts,emptyGrowth,isNormalForecast,representativeForecast} from "../lib/earnings-calendar";
import {readForecast,readForecastIndex,readForecastListMeta,readSchedules} from "../lib/earnings-calendar-store";
import {countMonth,daySchedules,supplementSchedules,scheduleIdentity} from "../lib/earnings-schedules";
import {CalendarCompanyRow} from "../components/EarningsCalendar";
import EarningsReportMarkdown from "../components/EarningsReportMarkdown";

test("January supplement keeps every issuer and separates totals, partial estimates and missing figures",async()=>{
  const rows=await readSchedules(),index=(await readForecastIndex()).filter(v=>!v.revised);
  // Replay the original January snapshot, including the 18 provisional dates moved to February.
  const januarySnapshot=rows.map(s=>{
    const prior=s.history?.at(-1)?.before;
    return s.date.startsWith("2027-02-") && prior?.date?.startsWith("2027-01-") && prior.status==="provisional"
      ? {...s,...prior} : s;
  });
  const jan=januarySnapshot.filter(s=>s.date.startsWith("2027-01-"));
  assert.equal(jan.length,880);
  assert.equal(new Set(jan.map(s=>s.code)).size,880);
  const day="2027-01-29";
  assert.equal(countMonth(januarySnapshot,"2027-01")[day].count,347);
  assert.equal(daySchedules(januarySnapshot,day).length,347);
  assert.equal(rows.find(s=>s.code==="4507" && s.date==="2027-02-05")?.status,"official_ir");
  const displayed=new Set<string>();
  for(const current of jan) {
    // Reconstruct the December supplement before the fiscal year correction.
    const s=current.code==="3560" ? {...current,...current.history!.at(-1)!.before} : current;
    const selection=calendarForecasts(index,s);
    const v=representativeForecast(selection);
    assert.ok(v||s.forecastHold,s.code);
    const previous={target:null,current:null,previousYear:null,revenueYoY:emptyGrowth(),profitYoY:emptyGrowth(),notes:[]};
    const row={...s,...selection,previous,financialsAvailable:null,forecastMeta:v?await readForecastListMeta(v):null};
    const html=renderToStaticMarkup(<CalendarCompanyRow row={row} selected={false} top={0} onSelect={()=>{}}/>);
    assert.ok(html.includes(s.code));
    if(!v){assert.match(html,/予測困難/);continue;}
    assert.ok(html.includes(v.id));
    if(!v.savedReference)continue;
    displayed.add(v.id);
    assert.equal(selection.forecast,null);
    assert.equal(isNormalForecast(v),false);
    assert.equal(v.preAnnouncement,true);
    assert.equal(row.forecastMeta?.id,v.id);
    const doc=await readForecast(v.id);
    assert.ok(doc);
    const {base}=doc.result.scenarios as {base:Record<string,number>};
    assert.equal(base.revenue??null,v.revenue);
    assert.equal(base.operating_profit??null,v.operatingProfit);
    assert.ok(doc.eligibility?.reasons.length);
    if(v.revenue==null){
      assert.equal(v.operatingProfit,null);
      assert.ok(Number.isFinite(base.partial_revenue));
      assert.match(html,/部分試算/);
      assert.match(doc.markdown,/全社合計には含めません/);
    } else assert.match(html,/参考予測/);
  }
  assert.equal(displayed.size,488);
  for(const quality of ["部分試算","参考予測"]){
    const v=index.find(v=>v.savedReference&&v.quality===quality)!;
    const doc=await readForecast(v.id);
    const report=renderToStaticMarkup(<EarningsReportMarkdown markdown={doc!.markdown}/>);
    assert.match(report,/<table>/);
    assert.match(report,/弱気[\s\S]*基本[\s\S]*強気/);
  }
});

test("February 1–15 displays one reviewed forecast per issuer after schedule changes",async()=>{
  const rows=await readSchedules(),index=await readForecastIndex();
  const jan=rows.filter(s=>s.date.startsWith("2027-01-"));
  const feb=rows.filter(s=>s.date>="2027-02-01" && s.date<="2027-02-15");
  assert.equal(jan.length,862);
  assert.equal(daySchedules(rows,"2027-01-29").length,331);
  assert.equal(feb.length,2326);
  assert.equal(new Set([...jan,...feb].map(s=>s.code)).size,3188);
  const added=feb.filter(s=>s.date>"2027-02-05");
  assert.equal(added.length,1728);
  assert.equal(added.filter(s=>s.status==="provisional").length,1525);
  for (const s of feb) {
    const v=representativeForecast(calendarForecasts(index,s));
    assert.ok(v?.revised && v.reviewExecuted && v.preAnnouncement,s.code);
    assert.equal(v.announcementDate,s.date,s.code);
    assert.equal(v.companyName,s.companyName,s.code);
    if(v.revised.halfYear)assert.ok(v.revised.dateOnly && !s.target,s.code);
  }
});

test("identity holds stay in force and stale schedule overrides cannot supersede later imports",async()=>{
  const s=(await readSchedules()).find(s=>s.code==="575A"&&s.date.startsWith("2027-01"))!;
  const idx=(await readForecastIndex()).filter(v=>!v.revised);
  assert.equal(s.financialLinkStatus,"hold");
  const v=calendarForecasts(idx,s).referenceForecast!;
  assert.ok(v.savedReference);
  assert.equal(calendarForecasts(idx,{...s,companyName:"別会社"}).versions.length,0);
  assert.equal(calendarForecasts(idx,{...s,target:null}).versions.length,0);
  const normal={...v,savedReference:false,id:"new",quality:"検証済み",reviewPassed:true,reviewExecuted:true,
    revenue:1,operatingProfit:1,eligibility:{...v.eligibility!,numericComplete:true,normal:true,machinePassed:true,dataComplete:true,reviewPassed:true}};
  assert.equal(calendarForecasts([v,normal],s).forecast,null);
  assert.equal(calendarForecasts([v,normal],{...s,financialLinkStatus:"verified"}).forecast?.id,"new");
  const newer={...s,updatedAt:"2027-01-01"};
  const changes=[{previous:{identity:scheduleIdentity(s),date:s.date,updatedAt:s.updatedAt},schedule:{...s,date:"2027-01-18"}}];
  assert.deepEqual(supplementSchedules([newer],{changes,holds:{}}),[newer]);
});

test("January revised reports match the schedule, preserve adoption and include a separate review",async()=>{
  const schedules=(await readSchedules()).filter(s=>s.date.startsWith("2027-01-"));
  const index=await readForecastIndex(),old=index.filter(v=>!v.revised);
  const revised=index.filter(v=>v.revised && v.announcementDate.startsWith("2027-01-"));
  assert.equal(new Set(revised.map(v=>v.code)).size,880);
  for(const s of schedules){
    const reports=calendarForecasts(index,s);
    const v=representativeForecast(reports)!;
    assert.equal(reports.forecast?.id,calendarForecasts(old,s).forecast?.id);
    assert.equal(v?.revised?.method,"v4e",s.code);
    assert.equal(v.code,s.code);
    assert.equal(v.announcementDate,s.date);
    assert.equal(v.preAnnouncement,true);
    assert.equal(v.reviewExecuted,true);
    assert.equal(isNormalForecast(v),false);
    assert.equal((await readForecastListMeta(v))?.id,v.id);
    const doc=(await readForecast(v.id))!;
    assert.match(doc.reviewMarkdown,/独立レビュー/);
    assert.ok(String(doc.review.comment).length>10);
    assert.equal(doc.review.verdict,v.revised?.verdict);
    assert.equal(Number.isFinite(v.revenue),true);
    assert.equal(Number.isFinite(doc.result.profit),true);
    assert.equal(v.operatingProfit,v.revised?.profitMetric==="営業利益"?doc.result.profit:null);
    if(s.code==="3560")assert.equal(v.target.fiscalYearEnd,"2027-08-31");
    const previous={target:null,current:null,previousYear:null,revenueYoY:emptyGrowth(),profitYoY:emptyGrowth(),notes:[]};
    const row={...s,...reports,previous,financialsAvailable:null,forecastMeta:await readForecastListMeta(v)};
    const html=renderToStaticMarkup(<CalendarCompanyRow row={row} selected={false} top={0} onSelect={()=>{}}/>);
    assert.ok(html.includes(v.id) && html.includes("改修版") && html.includes(v.revised!.verdict));
  }
});
