import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
const decompress=promisify(gunzip);
import type { CalendarSchedule, ForecastDetail, ForecastVersion, ForecastListMeta, ComparisonContext, ScheduleRegistry } from "../types/earnings-calendar";
import {mergeSchedules,applyIdentityReviews,supplementSchedules,includeCandidates,type ScheduleSupplement} from './earnings-schedules';

// Server-only filesystem adapter. Never import this module from a client component.
// Vercel receives a read-only build bundle; the offline importer updates it before deployment.
const root = () => process.env.EARNINGS_CALENDAR_DATA_DIR || path.join(process.cwd(),"server-data","earnings-calendar");
async function json<T>(name:string, fallback:T):Promise<T> {
  try {
    const raw=await readFile(path.join(root(),name));
    const data=name.endsWith(".gz") ? await decompress(raw) : raw;
    return JSON.parse(data.toString("utf8"));
  }
  catch(e) { if ((e as NodeJS.ErrnoException).code==="ENOENT") return fallback; throw e; }
}
let cached:{key:string;value:ScheduleRegistry}|null=null;
export async function readRegistry():Promise<ScheduleRegistry|null> {
  const file=path.join(root(),'registry.json');
  try {
    const info=await stat(file),key=`${file}:${info.mtimeMs}:${info.size}`;
    if(cached?.key===key)return cached.value;
    const value=await json<ScheduleRegistry>('registry.json',null as unknown as ScheduleRegistry);
    if(value.schemaVersion!==2 || !Array.isArray(value.schedules))throw new Error('Unsupported schedule registry');
    cached={key,value};return value;
  } catch(e) {if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}
}
export async function readSchedules() {
  const [legacy,registry,candidates,extra]=await Promise.all([json<CalendarSchedule[]>('schedules.json',[]),readRegistry(),
    json<CalendarSchedule[]>('calendar-candidates.json',[]),
    json<ScheduleSupplement>('schedule-supplement.json',{changes:[],holds:{}})]);
  const schedules=supplementSchedules(mergeSchedules(legacy,registry?.schedules??[]),extra);
  return applyIdentityReviews(includeCandidates(schedules,candidates),registry);
}
type SavedEntry={version:ForecastVersion;report:Omit<ForecastDetail,keyof ForecastVersion>};
let savedCache:{key:string;entries:Map<string,SavedEntry>}|undefined;
async function savedReferences() {
  const files=['saved-references.json','revised-references.json.gz'];
  const signature=await Promise.all(files.map(async name=>{
    const file=path.join(root(),name);
    try {
      const info=await stat(file);
      return [file,info.mtimeMs,info.size];
    } catch(e) {
      if((e as NodeJS.ErrnoException).code==='ENOENT')return [file,null];
      throw e;
    }
  }));
  const key=JSON.stringify(signature);
  if(savedCache?.key===key)return savedCache.entries;
  const rows=(await Promise.all(files.map(name=>json<SavedEntry[]>(name,[])))).flat();
  const entries=new Map(rows.map(row=>[row.version.id,row]));
  savedCache={key,entries};
  return entries;
}
export async function readForecastIndex() {
  const [index,saved,assessments]=await Promise.all([json<ForecastVersion[]>("index.json",[]),savedReferences(),
    json<Record<string,ForecastVersion['eligibility']>>("eligibility.json",{})]);
  const versions:ForecastVersion[]=index.map(v=>({...v,eligibility:assessments[v.id]}));
  for(const entry of saved.values())versions.push(entry.version);
  return versions;
}
export const readComparisonContexts = () => json<Record<string,ComparisonContext[]>>("comparison-contexts.json",{});
async function readDocument(id:string,saved=false) {
  if (!/^[0-9][0-9A-Z]{3}-[a-f0-9]{64}$/.test(id)) return null;
  if(saved) {
    const row=(await savedReferences()).get(id);
    return row?{...row.report,...row.version}:null;
  }
  const detail=await json<ForecastDetail|null>(`details/${id}.json`,null);
  return detail?.id===id ? detail : null;
}
export async function readForecast(id:string) {
  const saved=await readDocument(id,true);
  if(saved)return saved;
  const [detail,assessments]=await Promise.all([readDocument(id),
    json<Record<string,ForecastVersion['eligibility']>>("eligibility.json",{})]);
  return detail?{...detail,eligibility:assessments[id]}:null;
}

// Older indexes omit the report classification. Cache only the small projection
// of each immutable document, never its body or the mutable adoption decision.
const listMeta=new Map<string,ForecastListMeta>();
export async function readForecastListMeta(v:ForecastVersion):Promise<ForecastListMeta|null> {
  const key=path.join(root(),v.id);
  const cached=listMeta.get(key);
  if(cached)return cached;
  try {
    const doc=await readDocument(v.id,v.savedReference);
    if(!doc || doc.code!==v.code || doc.target.fiscalYearEnd!==v.target.fiscalYearEnd ||
      doc.target.quarter!==v.target.quarter || doc.revenue!==v.revenue || doc.operatingProfit!==v.operatingProfit) return null;
    const {classification,comparisons}=doc.result;
    const yoy=(comparisons as {yoy?:Record<string,{amount?:number|null}>}|undefined)?.yoy;
    // Same full-precision difference used by the importer, solely for the tooltip.
    const prior=(center:number|null,amount?:number|null)=>
      center!=null && amount!=null && Number.isFinite(center-amount) ? center-amount : null;
    const meta={id:v.id,classification:typeof classification==="string"?classification:"",
      previousRevenue:prior(v.revenue,yoy?.revenue?.amount),previousProfit:prior(v.operatingProfit,yoy?.operating_profit?.amount)};
    listMeta.set(key,meta);
    return meta;
  } catch {
    return null; // Do not hide other companies or mark a failed lookup as reviewed.
  }
}
