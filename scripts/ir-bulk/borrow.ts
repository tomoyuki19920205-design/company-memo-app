import manifest from "./manifest.json";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {hash,MAX} from "./rules";

// Only immutable, versioned Viewer reservations enter the original AI reader.
export async function borrow(ticker:string,url:string,revision?:string){
  if(!revision||revision.length>200||ticker==="1813"||!/^\d{3}[A-Z0-9]$/.test(ticker))return;
  const dir=path.resolve(process.cwd(),"../ir-bulk");
  const file=path.join(dir,"catalog.sqlite");
  if(!fs.existsSync(file))return;
  try {
    const {DatabaseSync}=await import("node:sqlite");
    const db=new DatabaseSync(file,{readOnly:true});
    try {
      const issuer=manifest.find(x=>x.ticker===ticker&&x.url===url&&x.digest===revision);
      const row=db.prepare("select v.digest,v.bytes,v.file,v.pages,w.checked from work w join versions v on w.id=v.id and w.digest=v.digest where w.t=? and w.url=? and ((w.rv=? and w.origin='viewer') or (w.origin=? and w.digest=? and v.pages=?)) and w.state='ready' and w.lease is null").get(ticker,url,revision,issuer?.origin??"-",issuer?.digest??"-",issuer?.pages??0);
      if(!row||!row.checked||Number(row.checked)>Date.now()||Number(row.checked)<Date.now()-7*86400000)return;
      const digest=String(row.digest);
      if(!/^[a-f0-9]{64}$/.test(digest)||(/^[a-f0-9]{64}$/.test(revision)&&digest!==revision))return;
      const src=String(row.file);
      if(issuer?src!==path.join(dir,"objects",digest+".pdf"):!/^\d{18}\.pdf$/.test(url.slice(-22))||![path.join(dir,"objects",digest+".pdf"),path.join(os.homedir(),"tdnet-production","state","data","docs",url.slice(-22))].includes(src))return;
      if(!fs.lstatSync(src).isFile()||fs.statSync(src).size>MAX)return;
      const data=new Uint8Array(fs.readFileSync(src));
      if(hash(data)!==digest||data.length!==row.bytes)return;
      return {data,total:Number(row.pages),receipt:()=>{
        const at=Date.now();
        try{fs.writeFileSync(path.join(dir,"handoff",at+"-"+digest+".json"),JSON.stringify({at,ticker,url,revision,digest}),{flag:"wx"})}catch{}
      }};
    } finally {db.close()}
  }catch{return}
}
