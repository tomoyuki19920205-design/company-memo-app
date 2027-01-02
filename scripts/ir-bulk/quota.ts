import fs from "node:fs";
import path from "node:path";

const GiB=1024**3;
export function feature(key:string){return !fs.existsSync(path.join(root(),"disable-"+key))}
function root(){
 const cwd=process.cwd();
 return path.basename(cwd)==="company-memo-app"?path.resolve(cwd,"../ir-bulk"):cwd;
}
export function budget(total:number,free:number,used:number,limit:number){
 const gb=[4,50,100].includes(limit)?limit:4;
 const floor=gb>4?Math.max(total*.1,20*GiB):2*GiB;
 return {used,free,gb,floor,allowed:Math.floor(Math.min(gb*GiB-used-GiB/2,free-floor)-72*1024**2)};
}
export function measure(){
 const dir=root(),d=fs.statfsSync(dir);
 let limit=4;
 try{limit=JSON.parse(fs.readFileSync(path.join(dir,"capacity.json"),"utf8")).approvedGiB}catch{}
 const sizes:Record<string,number>={};const seen=new Set<string>();
 function walk(p:string){
  if(!fs.existsSync(p))return;
  for(const f of fs.readdirSync(p,{withFileTypes:true})){
   const name=path.join(p,f.name);
   if(f.isDirectory()){walk(name);continue}
   if(!f.isFile())continue;
   const s=fs.statSync(name,{bigint:true});
   const key=s.ino?s.dev+"/"+s.ino:name;if(seen.has(key))continue;seen.add(key);
   const bucket=name.includes(path.sep+"tmp"+path.sep)?"temp":name.includes("runtime"+path.sep)?"runtime":/\.pdf$/i.test(name)?"pdf":/\.(png|jpg)$/i.test(name)?"image":/\.json\.gz$/.test(name)?"gzip":name.includes("objects"+path.sep)||name.includes("reading"+path.sep)?"text":name.includes("sqlite")?"database":name.includes("reports"+path.sep)?"reports":"other";
   sizes[bucket]=(sizes[bucket]??0)+Number(s.size);
  }
 }
 walk(dir);walk(path.resolve(dir,"../company-memo-app/scratch/discovery/reading"));
 return {...budget(d.blocks*d.bsize,d.bavail*d.bsize,Object.values(sizes).reduce((a,b)=>a+b,0),limit),sizes};
}
