// Optional, local copy of the metadata from a successful readback. No database access.
import fs from "node:fs";
import path from "node:path";
import {hash} from "./rules";
import {measure,feature} from "./quota";
import {readPages} from "../../lib/discovery/archive";
if(!feature("audit")||measure().allowed<32*1024**2)process.exit(0);
const [id,ticket,ticker,digest,hypothesis,at_time,total]=process.argv.slice(2);
if(!/^[1-9]\d{0,14}$/.test(id)||!/^[a-f0-9-]{36}$/.test(ticket)||!/^[0-9]{3}[0-9A-Z]$/.test(ticker)||
 !/^[a-f0-9]{64}$/.test(digest)||!/^ai-[a-f0-9]{30}$/.test(hypothesis)||!Number.isFinite(Date.parse(at_time))||
 !/^\d{1,2}$/.test(total)||Number(total)<1||Number(total)>80)throw Error("receipt");
const src=path.join("scratch/discovery/reading",digest);
if(hash(fs.readFileSync(src+".pdf"))!==digest||JSON.parse(readPages(src+".json")).pages.length!==Number(total))throw Error("original");
const file=path.resolve("../ir-bulk/input/readlog-"+id+".ndjson");
const data={id:Number(id),ticket,ticker,digest,hypothesis,at_time,pages:Number(total),reported:Number(total),risk:true,metadataOnly:true};
if(!fs.existsSync(file))fs.writeFileSync(file,JSON.stringify(data)+"\n",{flag:"wx"});
