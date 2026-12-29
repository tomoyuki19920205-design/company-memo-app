import type { CalendarRow, CalendarSchedule, ForecastListMeta, ForecastVersion, Growth, PreviousQuarter, TargetQuarter, ComparisonContext } from "../types/earnings-calendar";
import type { FinancialRecord } from "../types/financial";
import type { FinancialProvenance } from "./financial-loader";
import { buildFinancialTableModel } from "./financial-table-model";
import { FORECAST_SOURCES } from "./quarter-math";

export const scheduleLabels = {official:"公式確定",external:"外部サイト予定",provisional:"暫定",unconfirmed:"公式日未確認",official_ir:"公式IR確認済み",exchange:"取引所届出",unknown:"日程未判明",changed:"変更・延期",announced:"発表済み"};
export const emptyGrowth = (note = "比較値なし"): Growth => ({rate:null,label:"—",tone:"neutral",note});
function percentGrowth(rate:number, note:string):Growth {
  if (!Number.isFinite(rate*100)) return emptyGrowth("前年比の計算範囲外");
  return {rate,label:`${rate>=0?"+":""}${(rate*100).toFixed(1)}%`,tone:rate>0?"positive":rate<0?"negative":"neutral",note};
}
export function growth(current: number | null | undefined, previous: number | null | undefined): Growth {
  if (current == null || previous == null || !Number.isFinite(current) || !Number.isFinite(previous)) return emptyGrowth();
  const tone = current > previous ? "positive" : current < previous ? "negative" : "neutral";
  if (previous < 0) return {rate:null,label:current>=0?"黒転":current>previous?"赤縮":current<previous?"赤拡":"赤字横ばい",tone,note:`前年 ${previous} → 当期 ${current}`};
  if (current < 0 && previous > 0) return {rate:null,label:"赤転",tone,note:`前年 ${previous} → 当期 ${current}`};
  if (previous === 0) return emptyGrowth("前年ゼロのため率は非表示");
  return percentGrowth((current-previous)/previous,`前年 ${previous} → 当期 ${current}`);
}
function shiftFiscalEnd(day:string,months:number) {
  const source=new Date(day+"T00:00:00Z"),y=source.getUTCFullYear(),m=source.getUTCMonth(),d=source.getUTCDate();
  const sourceLast=new Date(Date.UTC(y,m+1,0)).getUTCDate();
  const destLast=new Date(Date.UTC(y,m+months+1,0)).getUTCDate();
  return new Date(Date.UTC(y,m+months,d===sourceLast?destLast:Math.min(d,destLast))).toISOString().slice(0,10);
}
export function yearBefore(day: string) { return shiftFiscalEnd(day,-12); }
export function previousTarget(target: TargetQuarter): TargetQuarter {
  return target.quarter === 1 ? {fiscalYearEnd:yearBefore(target.fiscalYearEnd),quarter:4}
    : {...target,quarter:target.quarter-1};
}
export function isNormalForecast(v: ForecastVersion) {
  return !v.savedReference && v.valid && v.preAnnouncement && v.reviewExecuted === true && v.reviewPassed === true
    && (v.eligibility?.policyVersion === 1 || v.eligibility?.policyVersion === 2) && v.eligibility.normal === true
    && Number.isFinite(v.revenue) && Number.isFinite(v.operatingProfit)
    && (v.eligibility.policyVersion !== 2 || v.eligibility.numericComplete === true)
    && v.eligibility.structure && v.eligibility.dataComplete && v.eligibility.machinePassed && v.eligibility.reviewPassed
    && ["検証済み","条件付き"].includes(v.quality);
}
export function latestForecast(versions: ForecastVersion[]) {
  // A post-announcement analysis must never silently replace a pre-announcement forecast.
  return versions.filter(isNormalForecast).sort((a,b) => Date.parse(b.asOf)-Date.parse(a.asOf) || Date.parse(b.savedAt)-Date.parse(a.savedAt) || b.id.localeCompare(a.id))[0] ?? null;
}
export function latestReference(versions: ForecastVersion[]) {
  return versions.filter(v=>v.valid).sort((a,b)=>Number(!!a.savedReference)-Number(!!b.savedReference)||
    Date.parse(b.asOf)-Date.parse(a.asOf)||Date.parse(b.savedAt)-Date.parse(a.savedAt)||b.id.localeCompare(a.id))[0]??null;
}
export function relevantVersions(versions: ForecastVersion[], code: string, date: string, target?: TargetQuarter | null) {
  return versions.filter(v=>v.code===code && (target ? v.target.fiscalYearEnd===target.fiscalYearEnd && v.target.quarter===target.quarter : v.announcementDate===date))
    // Keep the saved version, but never call it a pre-announcement forecast if
    // the newly scheduled date has moved to/before its analysis date (JST).
    .map(v=>({...v,preAnnouncement:v.preAnnouncement&&Date.parse(v.asOf)<Date.parse(`${date}T00:00:00+09:00`)}));
}
/** Keep the default report and list on the same version, without promoting references. */
export function calendarForecasts(index:ForecastVersion[], schedule:CalendarSchedule) {
  const versions = [schedule.code,...(schedule.codeAliases??[])]
    .flatMap(code=>relevantVersions(index,code,schedule.date,schedule.target))
    .filter(v=>v.revised ? v.savedReference && v.code===schedule.code && v.companyName===schedule.companyName &&
        (schedule.target ? !v.revised.halfYear : v.revised.dateOnly && v.announcementDate===schedule.date)
      : v.savedReference || (schedule.financialLinkStatus==="hold" && v.id===schedule.preferredReferenceId && !isNormalForecast(v))
      ? !!schedule.target && v.code===schedule.code && v.companyName===schedule.companyName
      : schedule.financialLinkStatus!=="hold");
  const forecast=latestForecast(versions);
  // Revised analyses can lead the display, never the normal adoption decision.
  const legacy=versions.filter(v=>!v.revised);
  const revised=latestReference(versions.filter(v=>v.revised && v.preAnnouncement && v.reviewExecuted));
  const revisedForecast=revised && !legacy.some(v=>v.valid && v.preAnnouncement && Date.parse(v.asOf)>Date.parse(revised.asOf)) ? revised : null;
  const latest=latestReference(legacy);
  const preferred=versions.find(v=>v.valid && v.preAnnouncement && v.id===schedule.preferredReferenceId);
  // Keep each report intact. Only fall back when the newer reference lacks figures.
  const available=(v:ForecastVersion)=>Number(v.revenue!=null)+Number(v.operatingProfit!=null);
  const best=legacy.filter(v=>v.savedReference && v.valid && v.preAnnouncement && !!schedule.target)
    .sort((a,b)=>available(b)-available(a)||Date.parse(b.asOf)-Date.parse(a.asOf)||Date.parse(b.savedAt)-Date.parse(a.savedAt))[0];
  const fallback=preferred && (!best || available(preferred)>=available(best))?preferred:best;
  const reference=fallback && latest && available(fallback)>available(latest)?fallback:latest;
  return {versions,forecast,revisedForecast,referenceForecast:forecast || revisedForecast ? null : reference};
}
export function representativeForecast(row:Pick<CalendarRow,"forecast"|"referenceForecast"|"revisedForecast">) {
  return row.revisedForecast ?? row.forecast ?? row.referenceForecast ?? null;
}

const qualityLabels = new Map([
  ["検証未了","未検収"],["検収未了","未検収"],["未検収","未検収"],["要修正","要修正"],
  ["保留","保留"],["条件付き","条件付き"],["条件付き参考","条件付き参考"],
  ["検証済み","検証済み"],["検収済み","検収済み"],["レビュー不合格","レビュー不合格"],
]);
export function forecastStatus(v:ForecastVersion,classification?:string|null) {
  if(v.revised && v.savedReference)return {
    label:v.revised.halfYear?"改修版・半期参考":"改修版・参考",
    review:v.reviewExecuted?"レビュー"+v.revised.verdict:"レビュー未実施",reference:true,
  };
  if(v.savedReference)return {
    label:v.revenue==null?(v.operatingProfit==null?"部分試算":"参考予測・営利のみ"):v.operatingProfit==null?"参考予測・売上のみ":"参考予測",
    review:v.reviewExecuted?"レビュー未通過":"レビュー未確認",reference:true,
  };
  const quality=qualityLabels.get(v.quality) ?? "状態未確認";
  const reference=!isNormalForecast(v);
  const conditional=classification==="条件付き参考試算" || classification==="条件付き参考";
  const unknown=classification===null || (classification && !conditional && classification!=="通常予想候補");
  const parts=[quality];
  if(conditional && !quality.includes("条件付き")) parts.push("条件付き参考");
  else if(reference && !quality.endsWith("参考")) parts.push("参考");
  if(unknown && quality!=="状態未確認") parts.push("状態未確認");
  const label=parts.join("・");
  const state=v.eligibility?.reviewState;
  const review=state==="not_reviewed" || v.reviewExecuted===false ? "レビュー未実施"
    : state==="not_passed" || v.reviewPassed===false || v.eligibility?.reviewPassed===false ? "レビュー未通過"
    : v.reviewExecuted===true && v.reviewPassed===true && (!state || state==="passed") ? "レビュー通過" : "レビュー未確認";
  return {label,review,reference};
}

// The importer stores the base scenario and its own result.comparisons.yoy (fraction).
// Never substitute the preceding quarter, live PL, or a different saved version.
type ForecastMetric="revenue"|"operatingProfit";
function forecastComparison(v:ForecastVersion, metric:ForecastMetric, meta?:ForecastListMeta|null) {
  const saved=metric==="revenue" ? v.revenueYoY : v.profitYoY;
  const prior=meta && meta.id===v.id ? (metric==="revenue"?meta.previousRevenue:meta.previousProfit) : undefined;
  const center=v[metric];
  const comparable=prior===undefined || (prior!==null && prior>0);
  const rate=comparable && center!=null && Number.isFinite(center) && center>=0 &&
    typeof saved?.rate==="number" && Number.isFinite(saved.rate*100) ? saved.rate : null;
  return {saved,prior,rate};
}
const centerFormat=new Intl.NumberFormat("ja-JP",{maximumFractionDigits:2});
const priorFormat=new Intl.NumberFormat("ja-JP",{maximumFractionDigits:3});
export function forecastGrowth(v:ForecastVersion, metric:ForecastMetric, meta?:ForecastListMeta|null):Growth {
  const center=v[metric];
  if (center==null || !Number.isFinite(center)) return {...emptyGrowth("中心値が未算定です"),label:"未算定"};
  const {saved,prior,rate}=forecastComparison(v,metric,meta);
  const comparison=prior!=null && Number.isFinite(prior) ? `前年同期 ${priorFormat.format(prior)} → ` : "";
  const note=`${comparison}中心 ${centerFormat.format(center)} 百万円（${v.revised?.period ?? `Q${v.target.quarter}単独`}）`;
  if (prior===0) return {...emptyGrowth(`${note} / 前年同期がゼロのため比較不能`),label:"比較不能"};
  if (rate!==null) return percentGrowth(rate,note);
  if (prior!==null && saved?.rate===null && ["黒転","赤転","赤縮","赤拡","赤字横ばい"].includes(saved.label)) {
    return {...saved,note:`${note} / ${saved.label}`};
  }
  const reason=saved?.note && saved.note!=="比較値なし" ? saved.note : "同じ条件の前年同期実績がありません";
  return {...emptyGrowth(`${note} / ${reason}`),label:"比較不能"};
}
function quarterEnd(period: string, quarter: number) {
  return shiftFiscalEnd(period,-(4-quarter)*3);
}
export function previousQuarter(data: FinancialRecord[], target: TargetQuarter | null, date: string,
  industry?: string | null, provenance?: FinancialProvenance[], contexts:ComparisonContext[]=[]): PreviousQuarter {
  const rows = buildFinancialTableModel(data,industry).standaloneRows;
  let wanted = target ? previousTarget(target) : null;
  const notes: string[] = [];
  if (!wanted) {
    // For schedule-only rows use the last completed quarter before the selected announcement.
    // The Viewer also carries non-quarter/legacy period labels. They cannot be
    // used as a calendar date; leave its PL presentation/calculation unchanged.
    const datedRows=rows.filter(r=>/^(?:[123]Q|FY)$/.test(r.quarter) && /^\d{4}-\d{2}-\d{2}$/.test(r.period) && Number.isFinite(Date.parse(r.period)) && new Date(r.period).toISOString().slice(0,10)===r.period);
    if(datedRows.length!==rows.length)notes.push('決算期・四半期表記が不明なPL行はカレンダー比較から除外');
    const candidates = datedRows.filter(r=>quarterEnd(r.period,r.quarter==="FY"?4:Number(r.quarter[0])) < date)
      .sort((a,b)=>quarterEnd(b.period,b.quarter==="FY"?4:Number(b.quarter[0])).localeCompare(quarterEnd(a.period,a.quarter==="FY"?4:Number(a.quarter[0]))));
    if (candidates[0]) wanted = {fiscalYearEnd:candidates[0].period,quarter:candidates[0].quarter==="FY"?4:Number(candidates[0].quarter[0])};
    notes.push("予測対象期未登録のため、選択日より前の最新完了四半期を表示");
  }
  const q = wanted?.quarter === 4 ? "FY" : `${wanted?.quarter}Q`;
  const current = rows.find(r=>r.period===wanted?.fiscalYearEnd && r.quarter===q);
  const prior = rows.find(r=>r.period===yearBefore(wanted?.fiscalYearEnd ?? "0000-01-01") && r.quarter===q);
  const out: PreviousQuarter = {target:wanted, revenueYoY:emptyGrowth(),profitYoY:emptyGrowth(),
    current:current?{revenue:current.sales,operatingProfit:current.profitDisplay.metric==="operating_profit"?current.operatingProfit:null}:null,
    previousYear:prior?{revenue:prior.sales,operatingProfit:prior.profitDisplay.metric==="operating_profit"?prior.operatingProfit:null}:null,notes};
  if (!current || !prior) { notes.push("前Qまたは前年同四半期が不足"); return out; }
  // Review artifacts can veto a comparison, but their historical numbers never feed PL.
  const contextsForQ=contexts.filter(c=>c.quarter===wanted!.quarter && [current.period,prior.period].includes(c.fiscalYearEnd));
  if (["scope","accountingBasis","unit"].some(k=>new Set(contextsForQ.map(c=>c[k as "scope"|"accountingBasis"|"unit"]).filter(Boolean)).size>1)) {
    const note="保存資料の比較条件に会計基準・連結範囲・単位の変更があり、前年比較は非表示";
    notes.push(note);out.revenueYoY=emptyGrowth(note);out.profitYoY=emptyGrowth(note);return out;
  }
  // Source rows for both standalone differences, not just the two final cumulative rows.
  const qs = wanted!.quarter>1 ? [q,`${wanted!.quarter-1}Q`] : [q];
  const inputs = data.filter(r=>!FORECAST_SOURCES.has(r.source) && qs.includes(r.quarter) && [current.period,prior.period].includes(r.period));
  const scopes = new Set(inputs.map(r=>r.consolidation_scope).filter(Boolean));
  const compare = (metric: "sales" | "operating_profit", a:number|null,b:number|null) => {
    if (scopes.size>1) return emptyGrowth("連結範囲の不一致");
    if (!provenance) return emptyGrowth("比較条件の取得未了");
    const matches = inputs.map(r=>provenance.filter(p=>p.ticker===r.ticker && p.period===r.period && p.quarter===r.quarter && p.metric===metric && Number(p.value)===r[metric] && !FORECAST_SOURCES.has(p.source)));
    if (matches.some(m=>m.length===0)) return emptyGrowth("累計差引きの入力値に比較条件が未確認のものがあります");
    const matched = matches.flat();
    const units = new Set(matched.map(p=>["million_yen","millions_jpy","百万円"].includes(p.unit??"")?"million_yen":p.unit).filter(Boolean));
    const knownScopes = new Set(matched.map(p=>p.accounting_scope).filter(x=>x && x!=="unknown"));
    const standards = new Set(matched.map(p=>p.document_type?.match(/IFRS|JGAAP|USGAAP/i)?.[0]?.toUpperCase()).filter(Boolean));
    if (units.size!==1 || !units.has("million_yen")) return emptyGrowth("単位が未確認または不一致");
    if (knownScopes.size>1 || standards.size>1) return emptyGrowth("会計基準・連結範囲の不一致");
    if (!knownScopes.size || !standards.size) {
      if (!notes.includes("既存PLに会計基準・連結範囲の完全な履歴がなく、同一基準比較は未確認")) notes.push("既存PLに会計基準・連結範囲の完全な履歴がなく、同一基準比較は未確認");
    }
    return growth(a,b);
  };
  out.revenueYoY=compare("sales",current.sales,prior.sales);
  out.profitYoY=current.profitDisplay.metric!=="operating_profit" || prior.profitDisplay.metric!=="operating_profit"
    ?emptyGrowth("既存Viewerの利益科目が営業利益以外のため、営業利益YoYは非表示")
    :compare("operating_profit",current.operatingProfit,prior.operatingProfit);
  return out;
}
export type CalendarSort = "code" | "previousRevenue" | "previousProfit" | "forecastRevenue" | "forecastProfit";
export function sortCalendarRows(rows:CalendarRow[],key:CalendarSort,ascending:boolean) {
  const val = (r:CalendarRow) => {
    if (key==="previousRevenue") return r.previous.revenueYoY.rate;
    if (key==="previousProfit") return r.previous.profitYoY.rate;
    const v=representativeForecast(r);
    return v ? forecastComparison(v,key==="forecastRevenue"?"revenue":"operatingProfit",r.forecastMeta).rate : null;
  };
  return [...rows].sort((a,b)=>{
    if(key==="code") return a.code.localeCompare(b.code)*(ascending?1:-1);
    const x=val(a),y=val(b);
    if(x==null || y==null) return x==null&&y==null?a.code.localeCompare(b.code):x==null?1:-1;
    return (x-y)*(ascending?1:-1)||a.code.localeCompare(b.code);
  });
}
export function resizeCalendar(panes: number[], divider:number, ratio:number) {
  const next = [...panes]; const sum=panes[divider]+panes[divider+1];
  next[divider]=Math.min(sum-.17,Math.max(.17,ratio)); next[divider+1]=sum-next[divider]; return next;
}
