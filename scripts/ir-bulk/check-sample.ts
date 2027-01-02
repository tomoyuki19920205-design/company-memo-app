import fs from "node:fs";
import {financialGrid} from "../../lib/discovery/quarter-check";
const input=(k:string)=>fs.readFileSync("../ir-bulk/input/"+k+".ndjson","utf8").trim().split(/\r?\n/).map(x=>JSON.parse(x));
const actual=input("pl-sample"),meta=input("pl-meta");
const out=[...new Set(actual.map(x=>x.ticker))].map(t=>{
 const rows=financialGrid(actual.filter(x=>x.ticker===t),meta.filter(x=>x.ticker===t),new Date(Date.now()+32400000).toISOString().slice(0,7));
 console.log(t,rows.length,rows.filter(r=>r.op.cumulative!==null&&r.sales.cumulative!==null).length,rows.filter(r=>r.op.single!==null).length,rows.at(-1));return {t,rows};
});
fs.writeFileSync("../ir-bulk/reports/financial8.json",JSON.stringify(out,null,2));
