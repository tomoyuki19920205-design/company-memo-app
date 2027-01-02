import {readPages,compressPages,hasPages} from "../../lib/discovery/archive";
import {measure,feature} from "./quota";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {hash,MiB,MAX,period,dayOf,official,family,checkCover} from "./rules";
import {extractPages} from "../../lib/discovery/extract-pdf";
import {documentUrls} from "../../lib/tdnet-alerts/monthly-source";

export const root=path.resolve(process.cwd()),input=path.join(root,"input"),
  archive=path.join(os.homedir(),"tdnet-production/state/data"),
  reading=path.resolve(root,"../company-memo-app/scratch/discovery/reading");
export const today=()=>new Date(Date.now()+32400000).toISOString().slice(0,10);
export const all=(db:DatabaseSync,q:string,...args:(number|string)[]):any[]=>db.prepare(q).all(...args);
export const one=(db:DatabaseSync,q:string,...args:(number|string)[]):any=>db.prepare(q).get(...args);
export function size(dir:string):number{
 if(!fs.existsSync(dir))return 0;
 return fs.readdirSync(dir,{withFileTypes:true}).reduce((n,f)=>{
  const file=path.join(dir,f.name);
  return n+(f.isDirectory()?size(file):f.isFile()?fs.statSync(file).size:0);
 },0);
}
export function capacity(){
 return measure();
}
export function openDB(){
 for(const dir of ["objects","reports","tmp","handoff"])fs.mkdirSync(dir,{recursive:true});
 const db=new DatabaseSync("catalog.sqlite");
 db.exec("pragma busy_timeout=2500; pragma journal_mode=WAL; pragma synchronous=FULL;"+
 "create table if not exists firms(t text primary key,name text,sector text,stage text,short int default 0);"+
 "create table if not exists work(id text primary key,t text,kind text,title text,url text,day text,period text,origin text,rv text,seen integer,rank int,state text default 'pending',attempt int default 0,next int default 0,lease text,expires int,issue text,digest text,checked int,etag text,modified text);"+
 "create index if not exists pending on work(state,next,rank);create index if not exists firm on work(t,kind);"+
 "create table if not exists versions(id text,digest text,bytes int,pages int,visual text,at int,file text,previous text,run text,primary key(id,digest));"+
 "create table if not exists proofs(id text,digest text,extracted text,primary key(id,digest));"+
 "create table if not exists requests(at int,run text,host text,url text,status int,bytes int);"+
 "create table if not exists hosts(host text primary key,next integer,why text,policy text,robots text,until integer);"+
 "create table if not exists runs(run text primary key,started int,ended int,mode text,report text);"+
 "create table if not exists locks(key text primary key,token text,expires int);"+
 "create table if not exists inventory(key text primary key,val text);"+
 "create table if not exists ledger(t text,file text,primary key(t,file));"+
 "create table if not exists history(id text,at int,action text,detail text);");
 return db;
}
export function readRows(name:string){
 const file=path.join(input,name+".ndjson");
 const rows=fs.existsSync(file)?fs.readFileSync(file,"utf8").trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s)):[];
 if(!["readlog","research"].includes(name)||!fs.existsSync(input))return rows;
 const seen=new Set(rows.map(x=>x.ticket));
 for(const f of fs.readdirSync(input).sort().filter(s=>s.startsWith(name+"-")&&/^\w+-\d+\.ndjson$/.test(s))){
  try{
   for(const s of fs.readFileSync(path.join(input,f),"utf8").split(/\r?\n/).filter(Boolean)){
    const x=JSON.parse(s);
    if(x.ticket&&!seen.has(x.ticket)){seen.add(x.ticket);rows.push(x)}
   }
  }catch{continue}
 }
 return rows;
}
export function localDb(file:string){
 const src=path.join(archive,file);
 if(!fs.existsSync(src)||fs.existsSync(src+"-journal")||fs.existsSync(src+"-wal")&&fs.statSync(src+"-wal").size>0) return;
 return new DatabaseSync("file:"+src.replaceAll("\\","/")+"?immutable=1&mode=ro",{readOnly:true});
}
export function add(db:DatabaseSync,t:string,title:string,url:string,day:string,origin:string,rv:string,rank:number,kind=family(title)){
 if(!title||title.length>380||!/^\d{3}[0-9A-Z]$/.test(t)||!url||url.length>650)return;
 if(day&&(dayOf(day)!==day||day>today()))return;
 const id=hash([t,url,rv].join("|"));
 db.prepare("insert or ignore into work(id,t,kind,title,url,day,period,origin,rv,seen,rank) values(?,?,?,?,?,?,?,?,?,?,?)")
 .run(id,t,kind,title,url,day,period(title),origin,rv,Date.now(),kind==="correction"?-5:rank);
}
export function inventory(db:DatabaseSync){
 const sources=["firms","old","queue","ledger","fiscal","focus-docs","focus-promoted"].map(n=>path.join(input,n+".ndjson")).concat(["company_ir_monitor.db","disclosure_resume.sqlite3"].map(n=>path.join(archive,n)));
 const key="sources4:"+sources.map(p=>fs.existsSync(p)?fs.statSync(p).mtimeMs:0).join(":");
 if(one(db,"select val from inventory where key='stamp'")?.val===key)return;
 const roster=readRows("firms"),codes=new Set(roster.map(x=>x.ticker));
 if(!codes.size)throw Error("no roster");
 const ir=localDb("company_ir_monitor.db"), td=localDb("disclosure_resume.sqlite3");
 const assets=ir?all(ir,"select a.ticker t,a.title,a.asset_url url,a.source_page_url page,a.first_seen_at seen from company_ir_assets a join company_ir_sources s on s.source_url=a.source_page_url and s.ticker=a.ticker where s.verified_from_official=1 and s.is_external=0 and s.status='active' and a.asset_type='earnings_material' and a.asset_url like 'https://%.pdf'"):[];
 const sites=ir?all(ir,"select distinct ticker t, source_url page from company_ir_sources where verified_from_official=1 and is_external=0 and status='active' and source_url like 'https://%' order by ticker, length(source_url)"):[];
 const logs=td?all(td,"select payload from disclosure_work where day>=?",today().slice(0,4).replace(/.*/,s=>String(+s-3))+"-01-01"):[];
 ir?.close();td?.close();
 db.exec("begin immediate");
 try{
 const firm=db.prepare("insert into firms(t,name,sector,stage) values(?,?,?,?) on conflict(t) do update set name=excluded.name,sector=excluded.sector,stage=excluded.stage");
 for(const f of roster)firm.run(f.ticker,f.company,f.sector,f.stage);
 const fiscal=db.prepare("insert into inventory values(?,?) on conflict(key) do update set val=max(val,excluded.val)");
 for(const x of readRows("fiscal"))for(const t of x.ts.split(","))if(codes.has(t)&&/^20\d\d-(?:0[1-9]|1[012])$/.test(x.p)&&x.p<=today().slice(0,7))fiscal.run("fiscal:"+t,x.p);
 const ledger=db.prepare("insert or ignore into ledger values(?,?)");
 for(const x of readRows("ledger"))for(const code of x.files.split(","))ledger.run(x.t,code);
 const queue=new Set<string>();
 let seq=0;
 for(const r of [...readRows("queue"),...readRows("focus-docs"),...readRows("focus-promoted")]){
  if(!codes.has(r.ticker)||!documentUrls({ticker:r.ticker,pdf_url:r.url,source_url:null,headline:"",disclosed_at:""}).length)continue;
  queue.add(r.url.slice(-22));
  const day=new Date(Date.parse(r.published)+32400000).toISOString().slice(0,10);
  add(db,r.ticker,r.title,r.url,day,"viewer",r.revision,seq++<60?1:70);
 }
 for(const x of readRows("old")){
  if(!x.digest||!x.url||!codes.has(x.ticker))continue;
  if(+x.pages<=2)db.prepare("update firms set short=1 where t=?").run(x.ticker);
  db.prepare("insert or ignore into inventory values(?,?)").run("read:"+x.digest,x.ticker);
 }
 for(const row of logs){
  const x=JSON.parse(row.payload),u=x.doc_url;
  if(codes.has(x.ticker)&&u&&/^https:\/\/www\.release\.tdnet\.info\/inbs\/\d{18}\.pdf$/.test(u)&&!queue.has(u.slice(-22)))
    add(db,x.ticker,x.title,u,x.published_at.slice(0,10),"tdnet","",65);
 }
 for(const s of sites){
  if(!codes.has(s.t)||!URL.canParse(s.page)||!/^https:\/\/[^/]+\/(?:jp\/|ja\/|japanese\/)?(?:ir|investor|investors|ir_info|ir_n)(?:[/.]|$)/i.test(s.page)||!/\/(?:[^.]+\/)?(?:[^.]*\.html?)?$/i.test(new URL(s.page).pathname))continue;
  if(official(s.page,new URL(s.page).origin))add(db,s.t,"公式IR一覧",s.page,"",s.page,"",/library|present|brief|setsumei|financial/i.test(s.page)?12:40,"index");
 }
 for(const a of assets){
  if(!codes.has(a.t))continue;
  try{
   const site=new URL(a.page).origin;
   if(!official(a.page,site)||!official(a.url,site,true)||/\.pdf$/i.test(a.page))continue;
   const day=dayOf(a.title),p=period(a.title);
   if((day||p)&& (day||p)<String(Number(today().slice(0,4))-3)) continue;
   add(db,a.t,a.title,a.url,day,a.page,"",family(a.title)==="briefing"?10:25);
   if(/\/(ir|investor|investors|ir_info|ir_n)(?:[/.]|$)/i.test(a.page))
    add(db,a.t,"公式IR一覧",a.page,"",a.page,"",40,"index");
  }catch{continue}
 }
 if(ir&&td)db.prepare("insert or replace into inventory values('stamp',?)").run(key);
 db.exec("commit");
 }catch(e){db.exec("rollback");throw e}
}
export function fiscalAnchors(db:DatabaseSync){
 return new Map<string,string>(all(db,`select t,max(p) p from (
 select substr(key,8) t,val p from inventory where key like 'fiscal:%'
 union all select t,period p from work where period<>'' and period<=? and kind in ('earnings','briefing') and (day<>'' or state='ready')
 ) group by t`,today().slice(0,7)).map(r=>[r.t,r.p]));
}
export function priorFile(row:any){
 const name=row.url.slice(-22);
 if(!/^\d{18}\.pdf$/.test(name)||!["viewer","tdnet"].includes(row.origin))return "";
 const f=path.join(archive,"docs",name);
 return fs.existsSync(f)&&fs.lstatSync(f).isFile()?f:"";
}
export function atomic(file:string,data:string|Uint8Array){
 const temp=path.join(root,"tmp",hash(file+Date.now()+Math.random()));
 fs.writeFileSync(temp,data,{flag:"wx"});
 fs.renameSync(temp,file);
}
export async function record(db:DatabaseSync,row:any,data:Uint8Array,run:string,local="",etag="",modified=""){
 if(data.length>MAX||Buffer.from(data.subarray(0,5)).toString()!=="%PDF-")throw Error("pdf");
 const digest=hash(data);
 if(/^[0-9a-f]{64}$/.test(row.rv)&&row.rv!==digest)throw Error("version");
 const parsed=await extractPages(new Uint8Array(data),path.join(root,"runtime/node_modules/pdfjs-dist"));
 const proof=checkCover(row.t,row.name,row.title,row.day,parsed.pages,true);
 const char=JSON.stringify({pages:parsed.pages});
 if(Buffer.byteLength(char)>10*MiB)throw Error("text-size");
 const existing=one(db,"select file from versions where digest=? limit 1",digest);
 const dest=path.join(root,"objects",digest);
 const file=existing&&fs.existsSync(existing.file)?existing.file:local||dest+".pdf";
 if(!fs.existsSync(file)&&file===dest+".pdf")atomic(file,data);
 if(hash(fs.readFileSync(file))!==digest)throw Error("corrupt");
 if(!hasPages(dest+".json")){
  if(feature("gzip"))atomic(dest+".json.gz",compressPages(char));
  else atomic(dest+".json",char);
 }
 if(readPages(dest+".json")!==char)throw Error("extract-mismatch");
 const now=Date.now(),previous=row.digest??null;
 db.exec("begin immediate");
 try{
  if(!one(db,"select 1 from work where id=? and lease=?",row.id,run))throw Error("lease");
  db.prepare("insert or ignore into proofs values(?,?,?)").run(row.id,digest,hash(char));
  db.prepare("insert or ignore into versions values(?,?,?,?,?,?,?,?,?)").run(row.id,digest,data.length,parsed.total,JSON.stringify(proof.visual),now,file,previous,run);
  db.prepare("update work set state='ready',digest=?,checked=?,period=?,day=?,next=?,lease=null,attempt=0,issue=null,etag=?,modified=? where id=? and lease=?")
   .run(digest,now,proof.period,proof.day,now+(row.origin==="viewer"?7:30)*86400000,etag,modified,row.id,run);
  db.prepare("insert into history values(?,?,?,?)").run(row.id,now,"checked",digest);
  db.exec("commit");
 }catch(e){db.exec("rollback");throw e}
 return {digest,total:parsed.total,duplicate:!!existing,visual:proof.visual};
}
