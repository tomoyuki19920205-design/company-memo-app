import fs from "node:fs";
import path from "node:path";
export function hint(ticker:string,digest:string){
 const base=path.resolve("../ir-bulk");
 if(fs.existsSync(path.join(base,"disable-selection")))return;
 const file=path.join(base,"reports","ranked.ndjson");
 if(!fs.existsSync(file)||fs.statSync(file).size>16*1024**2)return;
 for(const line of fs.readFileSync(file,"utf8").split(/\r?\n/)){
  if(!line.includes(digest))continue;
  const d=JSON.parse(line);
  if(d.t===ticker&&d.digest===digest)return {shadow:true,why:d.why,focus:d.focus,prior:d.compare,check:d.visual,unconfirmed:d.uncertain};
 }
}
