import type {CalendarSchedule,DayScheduleCount,ScheduleRegistry,ScheduleOverview} from '../types/earnings-calendar';

export const scheduleIdentity=(s:CalendarSchedule)=>s.target?`${s.code}:${s.target.fiscalYearEnd}:Q${s.target.quarter}`:s.id??`${s.code}:${s.date}:unresolved`;
export function applyIdentityReviews(schedules:CalendarSchedule[],registry:Pick<ScheduleRegistry,'companies'>|null) {
  const companies=new Map((registry?.companies??[]).map(c=>[c.code,c]));
  return schedules.map(s=>{
    const c=companies.get(s.code);
    if(!c)return s; // Legacy-only stores retain their existing verified mapping.
    const r=c.viewerIdentityReview;
    const bound=r && r.code===c.code && r.companyName===c.companyName && r.viewerCode===c.viewerCode && r.viewerName===c.viewerName;
    const verified=bound ? r.status==='verified' : c.viewerMatch==='matched';
    return {...s,financialLinkStatus:verified?'verified' as const:'hold' as const,
      financialLinkNote:bound?r.reason:verified?'企業名と証券コードを照合済み':'企業名と財務企業コードの対応が未確認のため、財務連動を保留'};
  });
}
export function mergeSchedules(legacy:CalendarSchedule[],registry:CalendarSchedule[]) {
  const map=new Map(legacy.map(s=>[scheduleIdentity(s),s]));
  for(const s of registry) {
    for(const alias of s.codeAliases??[]) if(s.target) map.delete(`${alias}:${s.target.fiscalYearEnd}:Q${s.target.quarter}`);
    map.set(scheduleIdentity(s),s);
  }
  return [...map.values()];
}
export interface ScheduleSupplement {
  changes:{previous?:{identity:string;date:string;updatedAt:string};schedule:CalendarSchedule}[];
  holds:Record<string,string>;
  preferred?:Record<string,string>;
}
export function supplementSchedules(rows:CalendarSchedule[],extra:ScheduleSupplement) {
  const byId=new Map(rows.map(s=>[scheduleIdentity(s),s]));
  for(const {previous,schedule} of extra.changes) {
    const key=scheduleIdentity(schedule);
    const old=previous && byId.get(previous.identity);
    // Only replace the exact snapshot we checked. A new registry import wins.
    if(previous && (!old || old.date!==previous.date || old.updatedAt!==previous.updatedAt))continue;
    if(byId.has(key) && byId.get(key)!==old)continue;
    if(old && previous) {
      byId.delete(previous.identity);
      const {history=[],...before}=old;
      byId.set(key,{...schedule,firstRegisteredAt:old.firstRegisteredAt??old.updatedAt,
        codeAliases:old.codeAliases,announcementTime:old.date===schedule.date?old.announcementTime:null,
        history:[...history,{changedAt:schedule.updatedAt,before}]});
    } else byId.set(key,schedule);
  }
  return [...byId.values()].map(s=>{
    const key=scheduleIdentity(s),hold=extra.holds[key],preferred=extra.preferred?.[key];
    if(preferred)return {...s,preferredReferenceId:preferred};
    return hold?{...s,forecastHold:hold}:s;
  });
}
// A confirmed change may cross month boundaries. Never count the candidate twice.
export function includeCandidates(rows:CalendarSchedule[],candidates:CalendarSchedule[]) {
  const byCode=new Map<string,CalendarSchedule[]>();
  for(const row of rows) {
    const group=byCode.get(row.code)??[];
    group.push(row);
    byCode.set(row.code,group);
  }
  for(const s of candidates) {
    const group=byCode.get(s.code)??[];
    const at=group.findIndex(r=>r.target && s.target
      ? scheduleIdentity(r)===scheduleIdentity(s) ||
        (r.target.quarter===s.target.quarter && r.target.fiscalYearEnd.slice(0,7)===s.target.fiscalYearEnd.slice(0,7))
      : r.date.slice(0,7)===s.date.slice(0,7));
    if(at<0)group.push(s);
    else {
      const old=group[at];
      const replace=s.status==='official_ir' && !['official','official_ir','announced','changed'].includes(old.status);
      group[at]={...(replace?s:old),...(s.forecastHold?{forecastHold:s.forecastHold}:{})};
    }
    byCode.set(s.code,group);
  }
  return [...byCode.values()].flat();
}
export function countMonth(schedules:CalendarSchedule[],month:string):Record<string,DayScheduleCount> {
  const days=new Map<string,Map<string,CalendarSchedule>>();
  for(const row of schedules) if(row.date.startsWith(month+'-')) {
    const codes=days.get(row.date)??new Map();codes.set(row.code,row);days.set(row.date,codes);
  }
  return Object.fromEntries([...days].map(([date,codes])=>{
    const statuses:DayScheduleCount['statuses']={};
    for(const r of codes.values()) statuses[r.status]=(statuses[r.status]??0)+1;
    return [date,{count:codes.size,statuses,coverage:'partial'}];
  }));
}
export function daySchedules(schedules:CalendarSchedule[],date:string) {
  const map=new Map<string,CalendarSchedule>();
  for(const row of schedules.filter(s=>s.date===date)) {
    const old=map.get(row.code);
    // Rare multiple periods on one day are surfaced; never duplicate company rows/counts.
    map.set(row.code,old?{...row,note:[row.note,'同日の対象決算期が複数あります。予定履歴・原資料を確認してください。'].filter(Boolean).join(' ')}:row);
  }
  return [...map.values()];
}
export function overviewOf(r:ScheduleRegistry|null):ScheduleOverview|null {
  if(!r)return null;
  return {updatedAt:r.updatedAt,masterAsOf:r.masterAsOf,period:r.period,coverage:r.coverage,coverageNote:r.coverageNote,stats:r.stats,sources:r.sources};
}

/** Use the same company set as the merged calendar, including provisional dates. */
export function calendarCoverage(registry:ScheduleRegistry|null,schedules:CalendarSchedule[]) {
  const overview=overviewOf(registry);
  if(!overview || !registry?.companies)return {overview,companies:registry?.unresolved??[]};
  const master=new Set(registry.companies.map(c=>c.code));
  const registered=new Set<string>(),official=new Set<string>(),exchange=new Set<string>();
  for(const s of schedules) {
    if(!master.has(s.code) || s.date<overview.period.from || s.date>overview.period.to)continue;
    registered.add(s.code);
    if(s.status==="official" || s.status==="official_ir" || s.status==="announced")official.add(s.code);
    if(s.status==="exchange")exchange.add(s.code);
    if(s.updatedAt>overview.updatedAt)overview.updatedAt=s.updatedAt;
  }
  const confirmed=new Set([...official,...exchange]);
  const pending=new Map(registry.unresolved.map(c=>[c.code,c]));
  const companies=registry.companies.filter(c=>!confirmed.has(c.code)).map(c=>{
    const row=pending.get(c.code)??{code:c.code,companyName:c.companyName,reason:"no_published_date_in_period",
      collectionStatus:"unknown",checkedAt:registry.updatedAt};
    return registered.has(c.code)?{...row,reason:"provisional"}:row;
  });
  const {failed,checked,notChecked}=overview.stats;
  const periodUnverified=schedules.filter(s=>master.has(s.code) && s.targetConfirmed===false).length;
  overview.stats={master:master.size,failed,checked,notChecked,periodUnverified,registeredCompanies:registered.size,confirmedCompanies:confirmed.size,
    officialIr:official.size,exchange:exchange.size,provisional:registered.size-confirmed.size,unknown:companies.length};
  overview.coverageNote="マスター内の企業を集計。暫定日は日程未確認に含みます。日別一覧にはマスター外の銘柄も含みます。";
  return {overview,companies};
}
