// Offline release step. Emit only whitelisted public references and numeric checks.
import fs from "node:fs";
import {createHash} from "node:crypto";
import {readPages} from "../../lib/discovery/archive";
import {hash} from "./rules";
import manifest from "./manifest.json";

const root="../ir-bulk/";
const rows=fs.readFileSync(root+"reports/ranked.ndjson","utf8").trim().split(/\r?\n/).map(x=>JSON.parse(x));
function verified(r:any){
 const m=manifest.find(x=>x.ticker===r.t);
 if(!m||!r.url.startsWith(m.origin.split("/").slice(0,3).join("/")+"/")||!/^https:\/\/[\w.-]+\/[\w./%_()-]+\.pdf$/.test(r.url)||!/^[a-f0-9]{64}$/.test(r.digest))throw Error("origin");
 const f=root+"objects/"+r.digest;
 if(hash(fs.readFileSync(f+".pdf"))!==r.digest)throw Error("version");
 return JSON.parse(readPages(f+".json")).pages;
}
const cards=manifest.map(m=>{
 const r=rows.find(x=>x.t===m.ticker&&x.digest===m.digest&&x.url===m.url);
 if(verified(r).length!==m.pages)throw Error("count");
 if(r.compare)verified(rows.find(x=>x.t===m.ticker&&x.digest===r.compare.digest&&x.url===r.compare.url));
 return {ticker:m.ticker,digest:m.digest,url:m.url,period:m.period,day:m.day,version:r.version,score:r.score,parts:r.parts,
  why:r.why,direction:r.direction,focus:r.focus.map((x:any)=>({page:x.page,old:x.old,confidence:x.confidence})),
  reference:r.compare?.url??null,total:m.pages,key:"ai-"+createHash("md5").update(m.ticker+"ir2-"+m.digest).digest("hex").slice(0,30)};
});
const decks=rows.filter(x=>manifest.some(m=>m.ticker===x.t)&&x.period>="2024-12"&&x.period<="2026-09"&&x.kind==="briefing"&&x.day)
.map(x=>{
 const pages=verified(x);
 const p=pages.find((p:any)=>/実績決算サマリー/.test(p.text.replace(/\s/g,"")));
 const s=p?.text.normalize("NFKC").replace(/[\s,]/g,"")??"";
 const sales=s.match(/売上収益\d+-(\d+)-/);
 const op=s.match(/営業利益\d+\(\d+\.\d+\)(\d+)\(\d+\.\d+\)/);
 const values=sales&&op&&s.includes("単位:億円")?[Number(sales[1]),Number(op[1])]:null;
 const direction=x.focus.find((z:any)=>z.changes.some((c:any)=>c.priorPublication));
 const revision=direction?.changes.find((c:any)=>c.priorPublication);
 return {t:x.t,ym:x.period,day:x.day,digest:x.digest,url:x.url,page:sales&&op?p.page:null,values,
  revision:revision?{page:direction.page,before:revision.before,after:revision.value,prior:revision.priorPublication}:null};
}).sort((a,b)=>a.t.localeCompare(b.t)||a.ym.localeCompare(b.ym));
for(const [name,body] of [["ir-selections",cards],["ir-decks",decks]])fs.writeFileSync("lib/discovery/"+name+".json",JSON.stringify(body,null,2)+"\n");
console.log(cards.map(x=>[x.ticker,x.score,x.why]),decks.map(x=>[x.t,x.ym,x.values,x.revision?.after]));
