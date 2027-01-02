import { capture } from "./discovery-source";
import { readFile, mkdir, writeFile, stat, statfs, readdir } from "node:fs/promises";

const dir = "scratch/discovery/reading";
async function main([ticker,company,id,...extra]:string[]) {
  if (!/^\d{3}[\dA-Z]$/.test(ticker) || !company || !/^140120\d{12}$/.test(id) || extra.length) throw Error("引数");
  await mkdir(dir,{recursive:true});
  const fs = await statfs(dir);
  if (fs.bavail * fs.bsize < 2 * 1024**3) throw Error("容量超過");
  let used = 0;
  for(const file of await readdir(dir)) {
    used += (await stat(dir+"/"+file)).size;
    if (used>4*1024**3) throw Error("容量超過");
  }
  const url = "https://www2.jpx.co.jp/disc/"+ticker+"0/"+id+".pdf";
  const {pages,digest,total} = await capture(ticker,url);
  const compact=(s:string)=>s.normalize("NFKC").replace(/[\s　・]/g,"").toUpperCase();
  const head = compact(pages[0].text).slice(0,1400);
  const issuer = head.match(/コード(?:番号|No\.?)?[:：]?([0-9]{3}[A-Z0-9])/i)?.[1];
  const m = head.match(/(20\d{2})年(\d{1,2})月(\d{1,2})日/);
  const title=head.match(/.{0,12}20\d{2}年\d{1,2}月期.{0,28}?決算短信(?:〔.{1,15}?〕)?(?:\(.{1,8}?\))?/)?.[0];
  if (issuer!==ticker || !m || !title || /訂正|差替/.test(head.slice(0,24))) throw Error("会社・コード・公表日・版の照合待ち");
  const day=m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0");
  if (new Date(day).toISOString().slice(0,10)!==day || day.replaceAll("-","")<id.slice(4,12)) throw Error("日付照合待ち");
  // 3840 定時総会議案1 20260603561994 p.40 とJPX銘柄情報。効力発生日前の開示に限る。
  const former = ticker==="3840" && company==="ヴィクトン" && day<"2026-09-01" && head.includes("上場会社名パス株式会社");
  if (!former && !head.split("上場取引所")[0].includes(compact(company))) throw Error("会社・コード・公表日・版の照合待ち");
  if (pages.some(p=>p.check)) throw Error("画像未確認");
  const cache = dir+"/"+digest+".json";
  const data=JSON.stringify({pages});
  await writeFile(cache,data,{flag:"wx"}).catch(e=>{if(e.code!=="EEXIST")throw e;});
  if ((await readFile(cache,"utf8"))!==data) throw Error("cache mismatch");
  const bytes=(await stat(dir+"/"+digest+".pdf")).size;
  console.log(JSON.stringify({ticker,status:"done",docs:[{issuer,company,day,title,url,digest,total,bytes,verified:true}]}));
}
main(process.argv.slice(2)).catch(e=>{
 console.error(["容量超過","画像未確認","会社・コード・公表日・版の照合待ち","日付照合待ち"].includes(e.message)?e.message:"取得失敗");
 process.exitCode=1;
});
