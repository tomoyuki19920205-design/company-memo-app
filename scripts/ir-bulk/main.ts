import seeds from "../../lib/discovery/priority-seed.json";
import {audit} from "./audit";
import {brief,issuerBatch,runSelection} from "./rank";
import {feature} from "./quota";
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {monthOffset} from "../../lib/discovery/periods";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {openDB,inventory,readRows,fiscalAnchors,one,all,priorFile,record,capacity,atomic,reading} from "./store";
import {MAX,MiB,delay} from "./rules";
import {netJob} from "./network";
import {report,lookup} from "./report";
const [cmd,...args]=process.argv.slice(2);
const opt=(name:string,fallback="")=>args.includes("--"+name)?args[args.indexOf("--"+name)+1]:fallback;
function num(name:string,fallback:number,max:number){
 const x=Number(opt(name,String(fallback)));
 if(!Number.isInteger(x)||x<1||x>max)throw Error(name);
 return x;
}
const run=randomUUID(),started=Date.now(),db=["brief","batch","lookup"].includes(cmd)?new DatabaseSync("catalog.sqlite",{readOnly:true}):openDB();
const RESERVE=MAX+5*MiB;
if(opt("id")){
 const ids=opt("id").split(",");
 if(!ids.every(x=>/^[a-f0-9]{64}$/.test(x)))throw Error("id");
}
const emit=(x:any)=>console.log(JSON.stringify(x));
const where:string[]=["w.t<>'1813'","w.t<>'132A'"];
const params:string[]=[];
for(const [flag,col] of [["id","w.id"],["ticker","w.t"],["kind","w.kind"],["origin","w.origin"]]){
 const a=opt(flag).split(",").filter(Boolean);
 if(a.length){where.push(col+" in ("+a.map(()=>"?").join(",")+")");params.push(...a)}
}
if(opt("from")){where.push("coalesce(nullif(w.period,''),w.day)>=?");params.push(opt("from"))}
if(opt("to")){where.push("coalesce(nullif(w.period,''),w.day)<=?");params.push(opt("to"))}
function busy(){
 const recent=fs.existsSync(reading)&&Date.now()-fs.statSync(reading).mtimeMs<20000;
 return os.freemem()<1024*MiB||recent;
}
const lock=(ms:number)=>db.prepare("insert into locks values('runner',?,?) on conflict(key) do update set token=excluded.token,expires=excluded.expires where locks.expires<?").run(run,Date.now()+ms,Date.now()).changes;
const stats={indexMs:0,pdfMs:0,waitMs:0,parseAndStoreMs:0,planMs:0,checked:0,reused:0,newPDF:0,briefings:0,bytes:0,readBytes:0,pages:0,hit:0,failed:0,discovered:0,reason:"complete",cpu:0,peakRSS:0};
async function collect(){
 const faster=opt("mode")==="scheduled"&&feature("speed");
 const seconds=num("seconds",150,600),count=num("count",25,200),limit=num("mib",120,500)*MiB;
 const deadline=started+seconds*1000;
 if(!lock(seconds*1000+120000))return emit({state:"busy"});
 try{
 if(fs.existsSync("paused")&&cmd!=="resume")return emit({state:"paused"});
 if(cmd==="resume"&&fs.existsSync("paused"))fs.renameSync("paused","reports/pause-"+started);
 db.prepare("insert into runs values(?,?,null,?,null)").run(run,started,opt("mode","manual"));
 const cap=capacity();
 if(cap.allowed<32*MiB){
   db.prepare("update runs set ended=?,report=? where run=?").run(Date.now(),JSON.stringify({reason:"disk-safety"}),run);
   return emit({state:"disk-safety"});
 }
 inventory(db);
 const usage24=one(db,"select sum(bytes) b,count(*) n from requests where at>?",Date.now()-86400000);
 const networkBudget=Math.min(limit,512*MiB-Number(usage24.b));
 const cached=new Set(all(db,"select t,url from work where state='ready' and next>? and origin like 'https:%'",Date.now()).map(x=>x.t+"|"+new URL(x.url).href));
 const pages=new Set(all(db,"select t,url from work where kind='index'").map(a=>a.t+"|"+a.url));
 const latest=fiscalAnchors(db);
 db.prepare("update work set lease=null,expires=null where lease is not null and expires<?").run(Date.now());
 const take=db.prepare("update work set lease=?,expires=? where id=? and lease is null");
 const pool=all(db,"select w.*,f.name,f.stage,f.short,coalesce(h.next,0) hold,h.until policyUntil from work w join firms f on w.t=f.t left join hosts h on h.host=substr(w.url,9,instr(substr(w.url,9),'/')-1) where w.lease is null and (w.state in ('pending','retry','ready','indexed')"+(opt("recheck")==="local-cover"&&opt("network")===""&&opt("ticker")?" or (w.state='held' and w.issue='cover' and w.kind='earnings' and w.origin='viewer')":"")+") and w.next<=? and "+where.join(" and ")+
  " order by w.rank, f.short desc, (f.stage='優先調査') desc,coalesce(nullif(w.period,''),w.day) desc,w.rowid",Date.now(),...params);
 const visited=new Set<string>(),hosts=new Set<string>();
 let startedCount=0,claimedBytes=0,processed=0;
 const cpu=process.cpuUsage();let last=os.cpus();
 function load(){
  const next=os.cpus();let total=0,idle=0;
  next.forEach((c,i)=>{for(const k of ["user","nice","sys","irq","idle"] as const){const diff=c.times[k]-last[i].times[k];total+=diff;if(k==="idle")idle+=diff}});
  last=next;return total?1-idle/total:0;
 }
 let lastSample=Date.now();
 let serial=Promise.resolve();
 async function task(w:any,local:string){
  const host=new URL(w.url).host;
  if(!take.run(run,deadline+60000,w.id).changes)return;
  try{
   const bytes=local?fs.statSync(local).size:0;
   if(bytes>MAX)throw Error("size");
   const x=local?{data:fs.readFileSync(local),etag:"",modified:""}:await netJob(db,w,run,deadline,stats,networkBudget);
   if(!x)return;
   if(local)stats.readBytes+=bytes;
   const job=serial.then(async()=>{
    if(Date.now()>=deadline||fs.existsSync("paused"))throw Error("stop");
    const parseAt=Date.now();
    const result=await record(db,w,x.data,run,local,x.etag,x.modified);
    stats.parseAndStoreMs+=Date.now()-parseAt;
    if(result.duplicate)stats.hit++;
    else{
     if(local)stats.reused++;else stats.newPDF++;
     stats.pages+=result.total;
     if(w.kind==="briefing")stats.briefings++;
    }
    stats.checked++;processed+=(local?0:x.data.length)+10*MiB;
   });
   serial=job.catch(()=>{});
   await job;
  }catch(e:any){
   const msg=String(e.message||"error").slice(0,100);
   const retry=msg==="stop"?Date.now()+60000:/^(429|503|50[0-9]|timeout|network)$/.test(msg)?delay(Number(msg),e.retry,w.attempt+1,Date.now()):0;
   db.prepare("update work set state=?,issue=?,next=?,attempt=attempt+1 where id=? and lease=?")
     .run(retry>0?"retry":"held",msg,retry,w.id,run);
   db.prepare("insert into history values(?,?,?,?)").run(w.id,Date.now(),"error",msg);
   stats.failed++;
  }finally{
   db.prepare("update work set lease=null,expires=null where id=? and lease=?").run(w.id,run);
   stats.peakRSS=Math.max(stats.peakRSS,process.memoryUsage().rss);
   hosts.delete(host);claimedBytes-=RESERVE;
  }
 }
 const todo=pool.filter(w=>!cached.has(w.t+"|"+new URL(w.url).href)).map(w=>({w,local:priorFile(w)})).filter(({w,local})=>local?opt("network")!=="only":pages.has(w.t+"|"+w.origin)&&["only","on"].includes(opt("network"))&&w.hold<=Date.now()&&w.hold>=0);
 function priority({w}:typeof todo[number]){
   const p=latest.get(w.t);
   if(w.rank<2)return w.rank;
   if(w.kind==="briefing"&&p&&[p,monthOffset(p,-12)].includes(w.period))return 3;
   if(w.kind==="briefing")return 6;
   if(w.kind==="qa"||w.kind==="plan")return 18;
   return w.rank;
 }
 todo.sort((a,b)=>priority(a)-priority(b));
 const decks=todo.filter(x=>!x.local&&x.w.kind==="briefing"&&(!x.w.period||x.w.period>=monthOffset(new Date().toISOString().slice(0,7),-28)));
 const paired=decks.filter(x=>x.w.policyUntil>Date.now());
 const distinct=(xs:typeof todo,n:number)=>{
  const picked=new Set<string>();
  return xs.filter(x=>!picked.has(x.w.t)&&picked.size<n&&picked.add(x.w.t));
 };
 const preferred=paired.sort((a,b)=>priority(a)-priority(b)||b.w.period.localeCompare(a.w.period));
 const priorityDecks=distinct([...distinct(preferred,Math.ceil(count*(faster?.55:.2))),...decks],Math.ceil(count*(faster?.65:1/3)));
 const due=todo.filter(x=>x.w.kind==="index").slice(0,Math.ceil(count/4));
 const wide=todo.filter(x=>x.w.kind!=="index"&&x.w.stage!=="優先調査"&&!x.w.short).slice(0,Math.ceil(count/5));
 const front=todo.filter(x=>x.local&&x.w.rank<=1).slice(0,Math.min(6,Math.ceil(count/4)));
 const retriable=distinct(todo.filter(x=>x.w.state==="retry"),Math.ceil(count/10));
 const behind=distinct(todo.filter(x=>x.w.kind==="qa"||x.w.kind==="plan"),Math.floor(count/12));
 const focused=new Set([...seeds,...readRows("focus-promoted")].map(s=>s.ticker));
 const focus=faster&&feature("focus")?distinct(todo.filter(x=>(focused.has(x.w.t)||x.w.stage==="優先調査")&&
    ["earnings","briefing","correction","plan","qa","index"].includes(x.w.kind)).sort((a,b)=>
    Number(!!b.local)-Number(!!a.local)||Number(b.w.kind==="briefing")-Number(a.w.kind==="briefing")||
    b.w.day.localeCompare(a.w.day)),Math.ceil(count/4)):[];
 const order=[...new Set([...focus,...front,...priorityDecks.slice(0,12),...retriable,...behind,...due.slice(0,3),...priorityDecks.slice(12),...due,...wide,...todo])];
 stats.planMs=Date.now()-started;
 const active=new Set<Promise<void>>();
 for(const {w,local} of order){
  if(startedCount>=count||Date.now()+5000>=deadline||fs.existsSync("paused"))break;
  if(!local&&w.origin.startsWith("https:")&&opt("site")&&!opt("site").split(",").includes(new URL(w.url).host))continue;
  if(visited.has(w.t))continue;
  if(Date.now()-lastSample>1600){
    if(load()>0.87){stats.reason="cpu";break}
    lastSample=Date.now();
  }
  if(busy()&&faster&&!startedCount){
   for(let i=0;i<12&&busy()&&Date.now()+9000<deadline&&!fs.existsSync("paused");i++)await new Promise(r=>setTimeout(r,2000));
  }
  if(busy()||fs.existsSync("paused")){stats.reason="reader-or-memory";break}
  if(cap.allowed<processed+claimedBytes+RESERVE+active.size*10*MiB+11*MiB&&w.kind!=="index"){stats.reason="capacity";continue}
  if(!local&&(usage24.n+startedCount*4+4>2400||stats.bytes+claimedBytes+RESERVE>networkBudget)){stats.reason="network-budget";continue}
  if(stats.bytes+stats.readBytes+claimedBytes+RESERVE>limit){stats.reason="budget";break}
  const host=new URL(w.url).host;
  if(!local&&hosts.has(host))continue;
  visited.add(w.t);hosts.add(host);startedCount++;claimedBytes+=RESERVE;
  const p=task(w,local).finally(()=>active.delete(p));active.add(p);
  if(active.size>=num("parallel",3,3))await Promise.race(active);
 }
 await Promise.all(active);
 if(fs.existsSync("paused"))stats.reason="paused";else if(Date.now()+5000>=deadline)stats.reason="time";
 const usage=process.cpuUsage(cpu);stats.cpu=(usage.system+usage.user)/1000;
 const result={...stats,run,started,ms:Date.now()-started,attempted:startedCount,eligible:todo.length,free:cap.free,used:cap.used};
 db.prepare("update runs set ended=?,report=? where run=?").run(Date.now(),JSON.stringify(result),run);
 if(startedCount)report(db,true);
 if(opt("mode")==="scheduled"&&!busy()&&Date.now()+5000<deadline){try{runSelection(db,deadline);if(Date.now()+6000<deadline&&!busy())audit()}catch{atomic("reports/selection-error-"+started+".txt","選別を保留、従来順を維持")}}
 emit(result);
 }finally{db.prepare("delete from locks where key='runner' and token=?").run(run)}
}
if(cmd==="pause"){atomic("paused",String(Date.now()));emit({paused:true})}
else if(cmd==="run"||cmd==="resume")await collect();
else if(cmd==="select"){
 if(!lock(240000))emit({state:"busy"});
 else try{emit(runSelection(db,Date.now()+150000))}finally{db.prepare("delete from locks where token=?").run(run)}
}
else if(cmd==="audit")emit(audit());
else if(cmd==="brief")emit(brief(opt("ticker"),opt("digest")));
else if(cmd==="batch")emit(issuerBatch(db));
else if(cmd==="lookup")emit(lookup(db,opt("ticker"),opt("kind"),opt("period"),num("count",3,5)));
else if(["status","plan","inventory","verify","export"].includes(cmd)){
 if(cmd==="inventory"||cmd==="plan"){if(capacity().allowed<32*MiB)throw Error("disk-safety");if(!lock(120000))throw Error("busy");try{inventory(db)}finally{db.prepare("delete from locks where token=?").run(run)}}
 emit(report(db,cmd==="export",cmd==="verify"));
}else throw Error("command");
db.close();
