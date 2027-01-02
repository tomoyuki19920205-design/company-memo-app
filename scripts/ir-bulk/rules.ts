import {category,monthOffset} from "../../lib/discovery/periods";
import {isIP} from "node:net";
import {createHash} from "node:crypto";
export const MiB=1024**2,MAX=12*MiB;
export const hash=(data:string|Uint8Array)=>createHash("sha256").update(data).digest("hex");
export const norm=(s:string)=>s.normalize("NFKC").replace(/[\s・　]/g,"").toUpperCase();
export const family=(title:string)=>{
 const s=norm(title);
 if(/訂正|差替|一部変更|撤回/.test(s))return "correction";
 if(/質疑|書き起こし|書起し|説明会要旨|Q&A/.test(s))return "qa";
 if(/決算短信/.test(s))return "earnings";
 if(/中期経営|中期計画|中計|経営計画/.test(s))return "plan";
 if(/月次/.test(s))return "monthly";
 if(/説明|補足|決算資料|データブック|データ集|PRESENTATION|BRIEFING|スライド/.test(s))return "briefing";
 return category(title);
};
export function dayOf(text:string){
 const m=norm(text).match(/(20\d{2})(?:年|[.\/-])(\d{1,2})(?:月|[.\/-])(\d{1,2})(?:日|[^\d]|$)/);
 if(!m)return "";
 const day=m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0");
 return Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day?day:"";
}
export function period(text:string){
 const s=norm(text),m=s.match(/(20\d{2})年(0?[1-9]|1[0-2])月期/);
 if(!m||/変則|決算期変更|上場廃止となった子会社/.test(s))return "";
 // Dividend schedules later on the first page mention every quarter.
 const heading=s.match(/.{0,8}20\d{2}年\d{1,2}月期.{0,24}?決算短信/)?.[0]??s;
 const q=/第?1四半期|1Q|Q1/.test(heading)?1:/第?2四半期|中間|上期|2Q|Q2/.test(heading)?2:/第?3四半期|3Q|Q3/.test(heading)?3:/通期|第?4四半期|4Q|Q4|月期(?:連結)?決算(短信|説明|補足|資料)/.test(heading)?4:0;
 return q?monthOffset(m[1]+"-"+m[2].padStart(2,"0"),(q-4)*3):"";
}
export function checkCover(ticker:string,company:string,title:string,date:string,pages:{text:string;check:boolean;page:number}[],trusted:boolean){
 const header=norm(pages.slice(0,2).map(p=>p.text).join(" ")).slice(0,2200);
 const code=header.match(/(?:証券コード|コード番号|銘柄コード|証券番号)[:：]?(\d{3}[A-Z0-9])/i)?.[1];
 const alias=ticker==="3840"&&company==="ヴィクトン"&&!!date&&date<"2026-09-01"&&header.includes("パス株式会社");
 const name=norm(company).replace(/株式会社/g,"");
 const named=name.length>=2&&header.includes(name);
 const kind=family(title),p=period(title),found=period(pages[0].text);
 const signals:Record<string,RegExp>={briefing:/説明|決算|補足|資料|データブック|PRESENTATION|BRIEFING|FINANCIALRESULTS/,
  earnings:/決算短信/,qa:/質疑|回答|質問|Q&A|説明会/,plan:/中期|経営計画|中計/,monthly:/月次|月度/};
 const printed=dayOf(pages[0].text.slice(0,450)),day=date||printed;
 if(!trusted||!header||code&&code!==ticker||!(alias||named||code===ticker))throw Error("issuer");
 if(date&&dayOf(date)!==date||day&&day>new Date(Date.now()+32400000).toISOString().slice(0,10))throw Error("date");
 if(kind==="earnings"&&(!code||!(named||alias)||!printed||date&&date!==printed))throw Error("earnings");
 if(kind==="briefing"&&found&&found>new Date(Date.now()+32400000).toISOString().slice(0,7))throw Error("period");
 if((signals[kind]&&!signals[kind].test(header))||(p&&found&&p!==found&&["earnings","briefing","qa"].includes(kind)))throw Error("cover");
 if(kind==="briefing"&&(!p&&!found||/決算短信〔/.test(header.slice(0,70))))throw Error("period");
 return {day,period:/変則|決算期変更/.test(title)?"":p||found,visual:pages.filter(p=>p.check).map(p=>p.page),kind};
}
export function publicIP(ip:string){
 if(isIP(ip)!==4)return false;
 const [a,b,c]=ip.split(".").map(Number);
 return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<32||
  a===100&&b>=64&&b<=127||a===192&&(b===168||b===0||b===88)||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
export function official(raw:string,origin:string,pdf=false){
 try{
  const u=new URL(raw);
  return u.origin===origin&&u.protocol==="https:"&&!u.port&&!u.username&&!u.password&&
   /^[a-z0-9.-]+\.(jp|com|net)$/i.test(u.hostname)&&!/(?:localhost|[.]local|[.]internal|^www2\.jpx\.co\.jp$|tdnet\.info$)/i.test(u.hostname)&&
   !u.search&&!u.hash&&!/%2e|%2f|%5c|[\\\x00-\x1f]/i.test(raw)&&raw.length<650&&(!pdf||/\.pdf$/i.test(u.pathname));
 }catch{return false}
}
export function robots(text:string,path:string) {
 if(/<html|<!doctype/i.test(text)||text.length>300000)return false;
 let matched=false,rule=false,longest=-1,allowed=true;
 for(const raw of text.split(/\r?\n/)){
  const m=raw.split("#")[0].trim().match(/^([\w-]+)\s*:\s*(.*)$/);
  if(!m)continue;
  const [,tag,pat]=m;
  if(tag.toLowerCase()==="user-agent"){
   if(rule)matched=false;
   matched ||= /^(?:\*|CompanyViewerIR)$/i.test(pat);rule=false;continue;
  }
  if(!matched)continue;
  rule=true;
  if(/^crawl-delay$/i.test(tag)&&Number(pat)>3)return false;
  if(!pat||!/^(?:allow|disallow)$/i.test(tag))continue;
  const prefix=pat.split(/[*$]/)[0];
  if(path.startsWith(prefix)&&prefix.length>=longest){
    allowed=/^allow$/i.test(tag)&&!pat.includes("*"); longest=prefix.length;
  }
 }
 return allowed;
}
export function delay(status:number,retryAfter:string|undefined,attempt:number,now:number){
 if([401,403,451].includes(status))return -1;
 if(status===404||attempt>=3)return 0;
 const retry=retryAfter?(/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-now):0;
 return now+Math.max(Number.isFinite(retry)?retry:0,60000*4**attempt);
}
