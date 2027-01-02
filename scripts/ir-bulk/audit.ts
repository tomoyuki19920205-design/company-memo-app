import fs from "node:fs";
import path from "node:path";
import {inspect} from "../../lib/discovery/audit";
import {readPages} from "../../lib/discovery/archive";
import {hash,MAX,MiB} from "./rules";
import {readRows,reading,atomic,capacity} from "./store";
import {feature} from "./quota";

function evidence(digest:string,page:number,total:number,finding:string){
 if(!/^[a-f0-9]{64}$/.test(digest))return "版異常";
 try{
 const file=path.join(reading,digest);
 if(!fs.existsSync(file+".pdf"))return "原本待ち";
 if(fs.statSync(file+".pdf").size>MAX||hash(fs.readFileSync(file+".pdf"))!==digest)return "原本不一致";
 const doc=JSON.parse(readPages(file+".json"));
 if(doc.pages.length!==total||doc.pages[page-1]?.page!==page)return "頁不一致";
 const p=doc.pages[page-1];
 if(p.check)return "図表待ち";
 const numbers=(s:string)=>s.normalize("NFKC").replace(/,/g,"").match(/\d+(?:\.\d+)?/g)??[];
 const source=new Set(numbers(p.text));
 const missing=numbers(finding).filter(x=>x.length>=3&&!source.has(x));
 return missing.length?"単位・換算・頁要確認":"版・頁照合";
 }catch{return "検証保留"}
}
export function audit(){
 if(!feature("audit")||capacity().allowed<32*MiB)return;
 const rows=readRows("research"),reads=readRows("readlog");
 const results=[];
 for(const x of rows){
  const b=x.body,scan=inspect(b,x.at_time);
  const refs=b.evidence.map((e:any)=>{
   const record=x.docs?.find((d:any)=>d.url===e.url);
   if(record&&Date.parse(record.published)>Date.parse(x.at_time))scan.errors.push("公表前の資料");
   if(record?.revision?.length===64&&record.revision!==e.digest)scan.errors.push("台帳版不一致");
   const state=evidence(e.digest,e.page,e.total,e.finding);
   if(state.includes("不一致"))scan.errors.push(state);
   return {digest:e.digest,page:e.page,state};
  });
  results.push({id:x.id,t:x.ticker,asOf:x.at_time,previous:b.previousKey,lane:x.lane,decision:b.decision,refs,...scan});
 }
 for(const x of reads){
  const state=evidence(x.digest,1,x.pages,"");
  const errors=[];
  if(x.pages!==x.reported||x.pages<1||x.pages>80)errors.push("全頁記録不足");
  if(x.revision?.length===64&&x.digest!==x.revision)errors.push("版不一致");
  if(!x.hypothesis||!x.risk)errors.push("根拠不足");
  results.push({id:x.hypothesis,t:x.ticker,asOf:x.at_time,lane:"first",pages:x.pages,state,errors,pending:["意味・図表の再照合"]});
 }
 fs.mkdirSync("audits",{recursive:true});
 for(const r of results){
  const text=JSON.stringify({...r,method:"cv-ir-audit.1",notified:false});
  const file="audits/"+hash(text)+".json";
  if(!fs.existsSync(file))atomic(file,text);
 }
 const summary={at:Date.now(),first:reads.length,review:rows.filter(x=>x.lane==="review").length,deep:rows.filter(x=>x.lane==="deep").length,
 unique:new Set(rows.map(x=>x.ticker)).size,results};
 atomic("reports/audit.json",JSON.stringify(summary));
 return {first:summary.first,deep:summary.deep,review:summary.review,unique:summary.unique};
}
