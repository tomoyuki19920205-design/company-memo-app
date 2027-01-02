import fs from "node:fs";
import type {DatabaseSync} from "node:sqlite";
import {readPages,compressPages} from "../../lib/discovery/archive";
import {all,atomic,capacity,readRows,today,fiscalAnchors} from "./store";
import {hash,MiB,MAX} from "./rules";
import {feature} from "./quota";
import {compare} from "./select";
import {monthOffset} from "../../lib/discovery/periods";
import policy from "./weights.json";
import manifest from "./manifest.json";
function load(v:any){
 if(!/^[a-f0-9]{64}$/.test(v.digest)||fs.statSync(v.file).size>MAX||hash(fs.readFileSync(v.file))!==v.digest)throw Error("original");
 const file="objects/"+v.digest+".json",text=readPages(file);
 if(v.extracted&&hash(text)!==v.extracted)throw Error("text digest");
 const doc=JSON.parse(text);
 if(doc.pages.length!==v.pages||doc.pages.some((p:any,i:number)=>p.page!==i+1||typeof p.text!=="string"))throw Error("coverage");
 return doc.pages;
}
export function issuerBatch(db:DatabaseSync){
 return manifest.map(({origin,...r})=>{
 const w=all(db,"select w.*,v.file,v.pages,v.bytes,p.extracted from work w join versions v using(id,digest) left join proofs p using(id,digest) where w.t=? and w.url=? and w.digest=? and w.state='ready' and w.lease is null and w.next>?",r.ticker,r.url,r.digest,Date.now())[0];
 if(!w||w.origin!==origin||w.period!==r.period||w.title!==r.title||w.bytes!==r.bytes||w.day!==r.day||load(w).length!==r.pages)throw Error("not eligible");
 return {...r,seen:new Date(r.seen).toISOString()};
 });
}
export function brief(t:string,digest:string){
 if(!/^\d{3}[A-Z0-9]$/.test(t)||!/^[a-f0-9]{64}$/.test(digest))throw Error("identity");
 const file="reports/ranked.ndjson";
 if(!fs.existsSync(file))return null;
 return fs.readFileSync(file,"utf8").trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s)).find(x=>x.t===t&&x.digest===digest)??null;
}
export function runSelection(db:DatabaseSync,deadline:number){
 if(!feature("selection"))return;
 const cap=capacity();
 if(cap.allowed<100*MiB)return {reason:"disk"};
 fs.mkdirSync("analysis",{recursive:true});
 const docs=all(db,`select w.id,w.t,f.name,f.sector,f.short,f.stage,w.period,w.kind,w.seen,w.day,w.url,w.rv,w.digest,w.title,w.checked,
 v.file,v.pages,v.bytes,v.previous,v.at,p.extracted,w.origin from work w join firms f using(t) join versions v using(id,digest)
 left join proofs p using(id,digest) where w.state='ready' and w.lease is null and w.next>? order by w.t,w.day,w.period,v.at`,Date.now());
 const known=readRows("readlog"),byHash=new Map(known.map(a=>[a.ticker+a.digest,a]));
 const registered=readRows("ir-registered");
 const history=readRows("research");
 const groups=new Map<string,any[]>(),out:any[]=[],errors:any[]=[],seen=new Set<string>();
 let fresh=0,space=0;
 const start=Date.now();
 for(const v of docs){
  const {t,name,sector,period,kind,day,title,url,digest,pages,rv}=v;
  if(seen.has(t+digest))continue;
  seen.add(t+digest);
  const k=t+"/"+kind;
  const prev=groups.get(k)??[];
  const earlier=prev.filter(x=>x.day&&day&&x.day<day&&(!x.period||!period||x.period<=period));
  const last=earlier.at(-1);
  const year=period?earlier.findLast(x=>x.period===monthOffset(period,-12)):null;
  const refs=[...new Set([last,year].filter(Boolean))];
  groups.set(k,[...prev,v]);
  const key=hash([policy.version,t,digest,v.short,...refs.map(x=>x.digest)].join("/"));
  const dest="analysis/"+key+".json",cached=fs.existsSync(dest+".gz");
  if(!cached&&(Date.now()>=deadline||space+24*MiB>cap.allowed||fs.existsSync("paused")))continue;
  try{
   let result:any;
   if(cached)result=JSON.parse(readPages(dest));
   else{
    const raw=load(v);
    const comparisons=(refs.length?refs:[null]).map(x=>({reference:x?{digest:x.digest,period:x.period,day:x.day,url:x.url}:null,
      ...compare(raw,x?load(x):[],kind,!!v.short)})).sort((a,b)=>b.score-a.score);
    result={comparisons,key,digest,t,version:policy.version};
    const payload=compressPages(JSON.stringify(result));space+=payload.length;
    atomic(dest+".gz",payload);fresh++;
   }
   const best=result.comparisons[0],top=best.pages[0];
   const linked=byHash.get(t+digest);
   const receipt=registered.find(m=>m.ticker===t&&m.url===url&&m.digest===digest);
   const verified=linked?.ticker===t&&(linked.url===url||linked.metadataOnly&&receipt)&&linked.pages===pages&&linked.reported===pages&&!!linked.hypothesis&&
    (linked.revision?.length!==64||linked.revision===digest);
   const evidence=history.filter(x=>x.ticker===t&&x.body.evidence?.some((e:any)=>e.digest===digest));
   const exact=linked?.ticker===t&&(linked?.url===url||linked?.metadataOnly&&receipt);
   out.push({t,name,sector,period,kind,title,day,url,seen:v.seen,revision:rv||digest,digest,pages,extraction:"pdfjs-5.4.624",
    key,version:policy.version,score:best.score,parts:top?.parts,rank:best.rank,urgent:best.urgent,uncertain:best.missing,
    compare:best.reference,visual:best.visual,why:top?.reasons,direction:top?.direction,
    focus:best.pages.slice(0,3).map((x:any)=>({page:x.page,old:x.prior,confidence:x.confidence,signals:x.names,changes:x.diffs.slice(0,3),months:x.months,counter:x.adverse,phase:x.signals[0]?.phase})),
    read:!!verified,ledgerId:exact&&linked.document_id?linked.document_id:receipt?.document_id??null,received:receipt?.received,ticket:exact?linked.ticket:null,hypothesis:verified?linked.hypothesis:null,
    savedAt:verified?linked.at_time:null,review:evidence.map(x=>[x.id,x.body.decision]),
    status:verified?"全頁記録あり":evidence.length?"部分確認":best.visual.length?"画像要確認":"未確認"});
  }catch(e){errors.push({t,digest,issue:(e as Error).message.slice(0,40)})}
 }
 out.sort((a,b)=>Number(b.urgent)-Number(a.urgent)||b.score-a.score||a.seen-b.seen);
 const lanes:Record<string,any[]>={};
 const prior=new Set(known.map(x=>x.ticker));
 const counterFile="reports/opportunities.json";
 const counters=fs.existsSync(counterFile)?JSON.parse(fs.readFileSync(counterFile,"utf8")):{};
 const lastRun=all(db,"select started from runs where mode='scheduled' and ended is not null order by started desc limit 1")[0]?.started;
 for(const lane of ["first","deep","review"]){
  const pool=out.filter(x=>!x.read&&(lane==="first"?!prior.has(x.t):prior.has(x.t)));
  const unique=pool.filter((x,i)=>i===pool.findIndex(y=>y.t===x.t));
  const low=unique.filter(x=>x.rank==="巡回").sort((a,b)=>a.seen-b.seen||a.sector.localeCompare(b.sector));
  const c=counters[lane]??={opportunities:0,rescued:0};
  if(lastRun&&c.last!==lastRun&&unique.length){
   c.last=lastRun;c.opportunities++;c.pick=null;
   if(c.opportunities>=(c.rescued+1)*policy.rescueEvery&&low.length&&!unique[0]?.urgent){
    const sectors=[...new Set(low.map(x=>x.sector))].sort();
    c.pick=low.find(x=>x.sector===sectors[c.rescued%sectors.length])?.digest;
    c.rescued++;
   }
  }
  const pick=low.find(x=>x.digest===c.pick);
  if(pick&&!unique[0]?.urgent){
   unique.splice(unique.indexOf(pick),1);unique.unshift(pick);
  }
  lanes[lane]=unique.slice(0,20).map(x=>[x.t,x.digest,x.score,x.rank]);
 }
 atomic(counterFile,JSON.stringify(counters));
 const anchors=fiscalAnchors(db),firms=all(db,"select t from firms"),grid:{t:string;periods:unknown[][]}[]=[];
 const indexed=new Map<string,any[]>();
 for(const x of out){
  const id=x.t+x.period;indexed.set(id,[...(indexed.get(id)??[]),x]);
 }
 let full=0;
 for(const {t} of firms){
  const end=anchors.get(t);
  const periods=end?Array.from({length:8},(_,i)=>{
   const p=monthOffset(end,(i-7)*3),rows=indexed.get(t+p)??[];
   return [p,...rows.map(x=>({kind:x.kind,digest:x.digest,focus:x.focus.map((z:any)=>z.page),status:x.status}))];
  }):[];
  if(periods.length===8&&periods.every(([, ...docs])=>docs.some(x=>typeof x!=="string"&&x.kind==="briefing"&&x.status==="全頁記録あり")))full++;
  grid.push({t,periods});
 }
 const scheduled=all(db,"select started,ended,report from runs where mode='scheduled' and ended is not null order by started desc");
 const windows=[.5,24,72].map(hours=>{
  const series=scheduled.filter(x=>x.started>start-hours*3600000);
  const by=(k:string)=>series.reduce((a,b)=>a+(JSON.parse(b.report)[k]??0),0);
  return {hours,runs:series.length,status:series.length>=hours*6?"集計":"観測中",pdf:by("newPDF"),reused:by("reused"),errors:by("failed"),
   decks:all(db,"select count(distinct v.digest) n from versions v join (select digest,min(at) at from versions group by digest) earliest using(digest,at) join work w using(id) join runs r on r.run=v.run where r.mode='scheduled' and w.origin like 'https:%' and w.kind='briefing' and r.ended is not null and r.started>?",start-hours*3600000)[0].n};
 });
 const sizes=Object.fromEntries([...new Set(docs.map(v=>v.kind))].map(k=>{
  const arr=docs.filter(v=>v.kind===k&&v.origin.startsWith("https:")).map(v=>v.bytes).sort((a,b)=>a-b);
  return [k,{n:arr.length,median:arr.length?(arr[Math.floor((arr.length-1)/2)]+arr[Math.floor(arr.length/2)])/2:null,mean:arr.length?arr.reduce((a,b)=>a+b,0)/arr.length:null,p90:arr[Math.ceil(arr.length*.9)-1]}];
 }));
 const summary={at:Date.now(),mode:"shadow",version:policy.version,ms:Date.now()-start,documents:out.length,full,companies:firms.length,
   errors,fresh,pending:seen.size-out.length,visual:out.filter(x=>x.visual.length).length,lanes,windows,sizes,
   sector:Object.fromEntries([...new Set(out.map(x=>x.sector))].map(s=>[s,out.filter(x=>x.sector===s).length])),
   unjudgedTop20:Math.min(20,out.length),capacity:cap};
 const roster=readRows("priority");
 const focus=[...new Set([...roster.map(x=>x.t),...readRows("focus-promoted").map(x=>x.ticker)])];
 const priority=focus.map(t=>{
  const available=out.filter(x=>x.t===t);
  const ref=roster.find(x=>x.t===t);
  return {t,seed:!!ref,version:ref?.id,earningsAtSnapshot:ref?.q??null,total:available.length,
   status:available.length?"原典候補あり":"原典補完待ち",quarters:grid.find(x=>x.t===t)?.periods,
   next:available.filter(x=>!x.read).slice(0,3).map(x=>({digest:x.digest,kind:x.kind,period:x.period,why:x.why,score:x.score,visual:x.visual,focus:x.focus}))};
 });
 atomic("reports/focus.ndjson",priority.map(x=>JSON.stringify(x)).join("\n"));
 atomic("reports/quarters.ndjson",grid.map(x=>JSON.stringify(x)).join("\n"));
 atomic("reports/ranked.ndjson",out.map(x=>JSON.stringify(x)).join("\n"));
 atomic("reports/selection.json",JSON.stringify(summary,null,2));
 atomic("reports/shadow-"+start+".json",JSON.stringify({at:start,lanes,existing:readRows("queue").slice(0,20).map(x=>x.ticker)}));
 return {fresh,ms:summary.ms,n:out.length,errors:errors.length,full};
}
