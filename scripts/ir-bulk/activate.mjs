import path from "node:path";
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
const base=path.resolve("../ir-bulk"),runtime=path.join(base,"runtime");
const db=new DatabaseSync(path.join(base,"catalog.sqlite"),{readOnly:true});
if(db.prepare("select 1 from locks where expires>?").get(Date.now()))throw Error("Wait for idle collector");
const v=fs.readFileSync(path.join(runtime,"candidate.txt"),"utf8").trim();
if(!/^ir-\d{13}\.mjs$/.test(v)||!fs.statSync(path.join(runtime,v)).isFile())throw Error("missing build");
const stamp=Date.now();
for(const [file,bytes] of [["launch.ps1",fs.readFileSync("scripts/ir-bulk/launch.ps1")],["active.txt",Buffer.from(v)]]){
 const dest=path.join(runtime,file);
 if(fs.existsSync(dest)){
  const prior=fs.readFileSync(dest);
  if(bytes.equals(prior))continue;
  fs.writeFileSync(path.join(runtime,file+"."+stamp+".previous"),prior,{flag:"wx"});
 }
 const tmp=path.join(runtime,file+"."+stamp+".tmp");
 fs.writeFileSync(tmp,bytes,{flag:"wx"});
 fs.renameSync(tmp,dest);
}
db.close();
console.log("active",v);
