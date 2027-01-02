import {readPages} from "../../lib/discovery/archive";
import fs from "node:fs";
import {createHash} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {all,one,atomic,capacity,today,fiscalAnchors,readRows} from "./store";
import {hash,MAX} from "./rules";
import {monthOffset} from "../../lib/discovery/periods";

function matchLedger(db:DatabaseSync){
 // Compatibility with the existing Viewer link identifiers. PDF integrity uses SHA-256.
 db.function("linkKey",{deterministic:true},(raw:any,decode:any)=>{
   let value=String(raw);
   if(decode)try{value=decodeURI(value)}catch{}
   return createHash("md5").update(value,"utf8").digest("hex");
 });
}
const fields=`w.t,f.name,w.kind,w.period,w.day,w.title,w.origin,w.url,w.rv,w.seen,w.checked,w.digest,w.state,w.issue,
 v.pages,v.bytes,v.visual,w.next,h.why,
 case when w.origin='viewer' or exists(select 1 from ledger l where l.t=w.t and l.file in(substr(w.url,-22,18),linkKey(w.url,0),linkKey(w.url,1))) then 1 else 0 end registered`;
const join=`from work w join firms f on f.t=w.t left join versions v on v.id=w.id and v.digest=w.digest
 left join hosts h on h.host=substr(w.url,9,instr(substr(w.url,9),'/')-1)`;
export function lookup(db:DatabaseSync,t:string,k:string,p:string,count:number){
 if(!/^\d{3}[0-9A-Z]$/.test(t)||!Number.isInteger(count)||count<1||count>5)throw Error("query");
 matchLedger(db);
 return all(db,`select ${fields} ${join} where w.t=? and w.state='ready' and w.lease is null and w.next>? and (?='' or w.kind=?) and (?='' or w.period=?) order by w.period desc,w.day desc limit ?`,t,Date.now(),k,k,p,p,count);
}
export function report(db:DatabaseSync,write=false,verify=false){
 matchLedger(db);
 const cap=capacity(),now=Date.now(),month=today().slice(0,7),cut=monthOffset(month,-((Number(month.slice(5))-1)%3));
 const rows=all(db,`select ${fields} ${join} where w.kind!='index'`),firms=all(db,"select t from firms");
 const registrations=readRows("ir-registered");
 for(const r of rows)if(registrations.some(m=>m.ticker===r.t&&m.url===r.url&&m.digest===r.digest&&m.document_id==="ir2-"+r.digest))r.registered=1;
 const knownCopies=new Set(rows.filter(r=>r.registered&&r.digest).map(r=>r.t+"|"+r.digest));
 for(const r of rows)if(!r.registered&&r.digest&&knownCopies.has(r.t+"|"+r.digest))r.registered=1;
 const last=fiscalAnchors(db),groups=new Map<string,Set<string>>(),pairs=new Set<string>(),found=new Set<string>(),ready=new Set<string>();
 const known=new Set(all(db,"select key from inventory where key like 'read:%'").map(x=>x.key.slice(5)));
 for(const r of readRows("readlog"))if(r.hypothesis&&r.pages===r.reported)known.add(r.digest);
 const proofMap=new Map(all(db,"select digest,extracted from proofs").map(x=>[x.digest,x.extracted]));
 const bad:string[]=[],sized=all(db,"select digest,max(bytes) bytes,pages,file from versions group by digest order by bytes");
 if(verify)for(const v of sized){
  try{
   const raw=readPages("objects/"+v.digest+".json");
   if(proofMap.has(v.digest)&&proofMap.get(v.digest)!==hash(raw))throw Error("extract");
   const text=JSON.parse(raw);
   if(text.pages.length!==v.pages||fs.statSync(v.file).size>MAX||hash(fs.readFileSync(v.file))!==v.digest)throw Error();
  }catch{bad.push(v.digest)}
 }
 const fresh=(r:any)=>r.state==="ready"&&r.next>now&&!bad.includes(r.digest);
 const count=(name:string,key:string)=>{
  if(!groups.has(name))groups.set(name,new Set());
  groups.get(name)!.add(key);
 };
 const totals:Record<string,number>={},byPeriod:Record<string,number>={};
 const bump=(o:Record<string,number>,k:string)=>o[k]=(o[k]??0)+1;
 const gaps:string[]=[],candidates:string[]=[];
 for(const r of rows){

  if(!r.registered&&r.origin.startsWith("https:")){
   count("outside/"+r.kind,r.url);
   if(fresh(r))count("awaiting/"+r.kind,r.digest);
   count("outsideURLs",r.url);count("outsideFirms",r.t);
   bump(byPeriod,r.kind+"/"+(r.period||"unknown"));
  }
  if(fresh(r)){
   count("verified",r.digest);count(r.registered?"registered":"awaiting",r.digest);
   count(r.visual==="[]"?"text":"visual",r.digest);
   if(known.has(r.digest))count("previouslyRead",r.digest);
   if(r.origin.startsWith("https:"))count("issuer/"+r.kind,r.digest);
   if(write)candidates.push(JSON.stringify({...r,visual:JSON.parse(r.visual),requiresImage:r.visual!=="[]",readAtSnapshot:known.has(r.digest),dateBasis:["tdnet","viewer"].includes(r.origin)?"publication":"listing-or-cover",reservationRequired:true}));
  }else{
   const why=r.issue||r.why||(r.digest?"recheck":r.origin.startsWith("https:")?"pending":"local-or-source-needed");
   bump(totals,why);if(write)gaps.push(JSON.stringify({t:r.t,kind:r.kind,url:r.url,period:r.period,why,next:r.next}));
  }
 }
 for(const r of rows){
  const l=last.get(r.t);
  if(r.day&&r.day.slice(0,7)>=monthOffset(cut,-24)&&r.day.slice(0,7)<cut){
   const q=r.day.slice(0,4)+"Q"+Math.ceil(Number(r.day.slice(5,7))/3);
   count("calendar/"+r.kind+"/found",r.t+q);
   if(fresh(r))count("calendar/"+r.kind+"/verified",r.t+q);
  }
  if(!l||!r.period||r.period<monthOffset(l,-21)||r.period>l||(Number(l.slice(-2))-Number(r.period.slice(-2)))%3)continue;
  count("fiscal/"+r.kind+"/found",r.t+r.period);
  if(fresh(r))count("fiscal/"+r.kind+"/verified",r.t+r.period);
  if(r.kind==="briefing"){
   found.add(r.t+r.period);if(fresh(r))ready.add(r.t+r.period);
  }
 }
 for(const {t} of firms){
  const l=last.get(t);
  if(!l){if(write)gaps.push(JSON.stringify({t,why:"period-unknown"}));continue}
  if(ready.has(t+l)&&ready.has(t+monthOffset(l,-12)))pairs.add(t);
  if(write)for(let i=0;i<8;i++){
   const p=monthOffset(l,-3*i);
   if(!found.has(t+p))gaps.push(JSON.stringify({t,period:p,kind:"briefing",why:"not-found-or-not-applicable"}));
  }
 }
 const bytes=sized.reduce((s,x)=>s+x.bytes,0),n=sized.length,mean=n?Math.ceil(bytes/n):0,p90=sized[Math.ceil(n*.9)-1]?.bytes??0;
 const summary={asOf:new Date().toISOString(),firms:firms.length,ledger:one(db,"select count(*) n from ledger").n,
  calendarStart:monthOffset(cut,-24),calendarEndExclusive:cut,calendarSlots:firms.length*8,fiscalSlots:last.size*8,unknownPeriod:firms.length-last.size,
  pairs:pairs.size,missingBriefing:last.size*8-found.size,unpublishedConfirmed:0,
  counts:Object.fromEntries([...groups].map(([k,v])=>[k,v.size])),gaps:totals,versions:n,bytes,mean,p90,
  remainingIfAllURLsUnique:(rows.length-n)*mean,capacity:cap,paused:fs.existsSync("paused"),bad:verify?bad:undefined,
  privateLookups:fs.readdirSync("handoff").length,
  pdfCheckpoints:proofMap.size,
  retries:one(db,"select count(*) n from work where state='retry' and next>0").n,
  blocked:all(db,"select why,count(*) n from hosts where next=-1 group by why"),
  deliveries:all(db,"select mode,count(*) runs,sum(json_extract(report,'$.newPDF')) networkPDF,sum(json_extract(report,'$.reused')) localPDF,sum(json_extract(report,'$.discovered')) links,sum(ended-started) elapsed from runs where ended is not null group by mode"),
  states:all(db,"select state,count(*) n,min(nullif(next,0)) next from work group by state"),
  network:one(db,"select count(*) requests,sum(bytes) bytes,count(distinct host) hosts from requests"),
  locks:all(db,"select expires from locks where expires>?",now),leased:one(db,"select count(*) n from work where lease is not null").n,
  lastErrors:all(db,"select at,detail from history where action='error' order by at desc limit 4"),
  recent:all(db,"select started,mode,ended,report from runs order by started desc limit 2").map(x=>({...x,report:JSON.parse(x.report)}))};
 if(write&&cap.allowed>Math.max(64*1024**2,4*(gaps.join("").length+candidates.join("").length))){
  atomic("reports/candidates.ndjson",candidates.join("\n")+"\n");
  atomic("reports/gaps.ndjson",gaps.join("\n")+"\n");
  atomic("reports/summary.json",JSON.stringify({...summary,byPeriod},null,2));
 }
 return summary;
}
