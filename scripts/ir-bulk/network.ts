import {hasPages} from "../../lib/discovery/archive";
import {request} from "node:https";
import {lookup} from "node:dns/promises";
import {setTimeout as sleep} from "node:timers/promises";
import fs from "node:fs";
import {parseDocument} from "htmlparser2";
import {hash,official,robots,delay,publicIP,MAX,MiB,norm,dayOf,period,family} from "./rules";
import {add,one,reading,today} from "./store";
import type {DatabaseSync} from "node:sqlite";
type Reply={status:number;data:Buffer;retry?:string;etag?:string;modified?:string;type:string};
function fetchBounded(url:string,ip:string,max:number,headers:Record<string,string>,deadline:number):Promise<Reply>{
 return new Promise((resolve,reject)=>{
  const u=new URL(url);
  const req=request({hostname:ip,servername:u.hostname,path:u.pathname,agent:false,method:"GET",port:443,
    headers:{Host:u.hostname,"User-Agent":"CompanyViewerIR/1.0 (personal IR archive; no redistribution)","Accept-Encoding":"identity",...headers},
    signal:AbortSignal.timeout(Math.max(1,Math.min(12000,deadline-Date.now())))},res=>{
   const status=res.statusCode??0;
   const chunks:Buffer[]=[];let n=0;
   const done=()=>resolve({status,data:Buffer.concat(chunks),retry:res.headers["retry-after"],etag:res.headers.etag,modified:res.headers["last-modified"],type:res.headers["content-type"]??""});
   if(status!==200){done();res.destroy();return}
   if(Number(res.headers["content-length"])>max){reject(Error("size"));res.destroy();return}
   res.on("data",(b:Buffer)=>{
    n+=b.length;
    if(n>max){reject(Error("size"));res.destroy()}else chunks.push(b);
   });
   res.on("error",()=>reject(Error("network")));res.on("end",done);
  });
  req.on("error",e=>reject(Error(e.name==="AbortError"?"timeout":"network")));req.end();
 });
}
const decode=(b:Buffer)=>new TextDecoder(/shift[_-]?jis|windows-31j/i.test(b.subarray(0,3000).toString("ascii"))?"shift_jis":"utf8").decode(b);
export function links(html:string,page:string){
 const result:{label:string;url:string;context:string}[]=[];
 const walk=(d:any,depth=0):string=>{
  if(depth>60||["script","style"].includes(d.name))return "";
  if(d.type==="text")return d.data;
  const msg=(d.children??[]).map((c:any)=>walk(c,depth+1)).join(" ").replace(/\s+/g," ").trim().slice(0,500);
  if(d.name==="a"&&typeof d.attribs.href==="string"&&result.length<1500){
   try{
    const u=new URL(d.attribs.href,page);u.hash="";
    if(official(u.href,new URL(page).origin))result.push({url:u.href,label:msg,context:html.slice(Math.max(0,d.startIndex-220),d.startIndex).replace(/<[^>]+>/g," ").replace(/\s+/g," ").slice(-110)});
   }catch{}
  }
  return msg;
 };
 walk(parseDocument(html,{withStartIndices:true}));return result;
}
export function termsPermit(html:string){
 const text=norm(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"").replace(/<[^>]+>/g,""));
 return /私的(使用|利用|に)|個人的(な)?(使用|利用|目的)|個人(で|の範囲|の私的)|私的に|私的な(使用|利用)/.test(text)&&
 !/スクレイピング|クローラ|自動(収集|取得|的に取得|アクセス)|機械的|ロボットによる|アクセスツール|大量(の)?(アクセス|ダウンロード)|一切の複製を禁止/.test(text);
}
export async function netJob(db:DatabaseSync,w:any,run:string,deadline:number,stats:any,budget=Infinity){
 const site=new URL(w.origin).origin,host=new URL(w.origin).host;
 if(!official(w.origin,site)||!official(w.url,site,w.kind!=="index")||!one(db,"select 1 from work where t=? and origin=? and kind='index'",w.t,w.origin))throw Error("not-verified");
 const prior=one(db,"select * from hosts where host=?",host);
 if(prior&&(prior.next<0||prior.next>Date.now()))throw Error("wait");
 const blocked=(why:string):never=>{
  db.prepare("insert into hosts(host,next,why) values(?,-1,?) on conflict(host) do update set next=-1,why=excluded.why").run(host,why);
  throw Error(why);
 };
 const ips=await lookup(host,{family:4,all:true}).then(list=>list.map(x=>x.address)).catch(()=>{throw Error("network")});
 if(!ips.length||ips.some(x=>!publicIP(x)))return blocked("dns-policy");
 let policy=prior?.robots??"";
 async function get(url:string,max:number,allow404=false,conditional=false){
  if(!official(url,site)||!robots(policy,new URL(url).pathname))throw Error("robots");
  const wait=one(db,"select next from hosts where host=?",host)?.next??0;
  if(wait>Date.now()){const start=Date.now();await sleep(Math.max(0,wait-start));stats.waitMs+=Date.now()-start}
  if(Date.now()+3000>=deadline||fs.existsSync("paused")||Date.now()-fs.statSync(reading).mtimeMs<20000)throw Error("stop");
  if(stats.bytes+stats.readBytes+max>budget)throw Error("stop");
  db.prepare("insert into hosts(host,next) values(?,?) on conflict(host) do update set next=excluded.next").run(host,Date.now()+3200);
  const headers:Record<string,string>={};
  if(conditional&&w.etag)headers["If-None-Match"]=w.etag;
  if(conditional&&w.modified)headers["If-Modified-Since"]=w.modified;
  const start=Date.now();
  let r:Reply;
  try{r=await fetchBounded(url,ips[0],max,headers,deadline)}
  catch(e){db.prepare("insert into requests values(?,?,?,?,0,?)").run(start,run,host,url,max);stats.bytes+=max;throw e}
  stats[max===MAX?"pdfMs":"indexMs"]+=Date.now()-start;
  db.prepare("insert into requests values(?,?,?,?,?,?)").run(start,run,host,url,r.status,r.data.length);
  stats.bytes+=r.data.length;
  if([401,403,451].includes(r.status))return blocked("denied-"+r.status);
  if([429,503].includes(r.status)){
   db.prepare("update hosts set next=?,why=? where host=?").run(delay(r.status,r.retry,1,Date.now()),String(r.status),host);
  }
  if(allow404&&r.status===404)return r;
  if(r.status>=300&&r.status<400&&r.status!==304&&!prior?.policy)return blocked("redirect-"+r.status);
  if(r.status!==200&&!(conditional&&r.status===304))throw Object.assign(Error(String(r.status)),{retry:r.retry});
  return r;
 }
 let listing="",first:Reply|undefined;
 if(!prior?.policy||prior.until<Date.now()){
  policy="";
  const r=await get(site+"/robots.txt",256*1024,true);
  policy=r.status===404?"":decode(r.data);
  if(!robots(policy,new URL(w.origin).pathname))return blocked("robots");
  first=await get(w.origin,2*MiB);
  listing=decode(first.data);
  const terms=links(listing,w.origin).find(l=>/利用(条件|規約|にあた|について|上の|に際|ガイド)|サイトポリシー|ご利用に当|利用に当|サイトの使い方|terms of use|site policy/i.test(l.label)&&!/個人情報|プライバシー|SNS|ソーシャル/.test(l.label)&&!l.url.endsWith(".pdf"));
  if(!terms)return blocked("terms-unknown");
  const html=decode((await get(terms.url,2*MiB)).data);
  if(!termsPermit(html))return blocked("terms-hold");
  db.prepare("update hosts set policy=?,robots=?,until=?,why=null where host=?").run(terms.url,policy,Date.now()+86400000,host);
 }
 const index=w.kind==="index";
 const response=index&&first?first:await get(w.url,index?2*MiB:MAX,false,true);
 const complete=(state:string,days:number)=>db.prepare("update work set state=?,checked=?,next=?,attempt=0,issue=null,etag=?,modified=? where id=?").run(state,Date.now(),Date.now()+days*86400000,response?.etag??"",response?.modified??"",w.id);
 if(response?.status===304){
  if(!index){
   const v=one(db,"select file from versions where id=? and digest=?",w.id,w.digest);
   if(!v||!fs.existsSync(v.file)||fs.statSync(v.file).size>MAX||hash(fs.readFileSync(v.file))!==w.digest||!hasPages("objects/"+w.digest+".json")){
    db.prepare("update work set etag='',modified='',state='retry',next=?,issue='cache-missing' where id=?").run(Date.now()+60000,w.id);
    return;
   }
  }
  stats.hit++;complete(index?"indexed":"ready",index?7:30);return}
 if(index){
  const page=decode(response.data);
  for(const a of links(page,w.origin)){
   if(!robots(policy,new URL(a.url).pathname))continue;
   if(!official(a.url,site,true)){
    if(/^(?:20\d{2}年度?|決算説明資料|決算説明会資料|決算情報|決算資料|IRライブラリ)$/i.test(norm(a.label))&&/^\/(?:ja\/|jp\/)?(?:ir|investors?)\/[a-z0-9_./-]*$/i.test(new URL(a.url).pathname)&&
       one(db,"select count(*) n from work where t=? and kind='index'",w.t).n<15)
     add(db,w.t,"公式IR一覧",a.url,"",a.url,"",12,"index");
    continue;
   }
   const title=a.label.trim().slice(0,300);
   const k=family(title);
   if(k==="other"||title.length<4||!/(決算|説明会|説明資料|補足|月次|経営計画|配当|修正|訂正|質疑|データブック|事業譲渡|異動|プレゼン|PRESENTATION)/i.test(title))continue;
   const day=dayOf(title)||dayOf(a.context.slice(-55)),p=period(title);
   if((day||p)&& (day||p)<String(Number(today().slice(0,4))-3))continue;
   if(!one(db,"select id from work where t=? and url=?",w.t,a.url)){
    add(db,w.t,title,a.url,day,w.origin,"",k==="briefing"?4:20);
    if(one(db,"select 1 from work where t=? and url=?",w.t,a.url))stats.discovered++;
   }
  }
  complete("indexed",7);return;
 }
 if(!response||/html|xml|text\//i.test(response.type))throw Error("format");
 return {data:response.data,etag:response.etag,modified:response.modified};
}
