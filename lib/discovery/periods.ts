import {isCorrectionDisclosureTitle} from "../tdnet-alerts/notification-policy";
export type Filing={headline:string;disclosed_at:string;detected_at?:string;pdf_url?:string;source_url?:string};
export function category(text:string) {
  const t=text.normalize("NFKC").replace(/\s/g,"");
  if(isCorrectionDisclosureTitle(t)||/修正|撤回/.test(t))return "revision";
  if(/決算短信/.test(t))return "earnings";
  if(/質疑|書き起こし|説明会|説明資料|補足|月次/.test(t))return "briefing";
  if(/中期|経営計画|統合報告|有価証券報告|半期報告/.test(t))return "plan";
  if(/異動|再編|買収|譲渡|減損|設備|子会社|合併/.test(t))return "change";
  if(/配当|自己株|消却|保有株|総会|還元|資本政策/.test(t))return "return";
  return "other";
}
export function monthOffset(ym:string,months:number){
  return new Date(Date.UTC(Number(ym.slice(0,4)),Number(ym.slice(5,7))-1+months,1)).toISOString().slice(0,7);
}
export function fiscalMonth(title:string){
  const text=title.normalize("NFKC").replace(/\s/g,"");
  const m=text.match(/(20\d{2})年(0?[1-9]|1[0-2])月期/);
  if(!m||category(text)!=="earnings"||/変則|決算期変更|持株会社設立|上場廃止となった子会社/.test(text))return null;
  return monthOffset(m[1]+"-"+m[2].padStart(2,"0"),/第1四半期/.test(text)?-9:/第2四半期|中間/.test(text)?-6:/第3四半期/.test(text)?-3:0);
}
export function quarterGrid(cut:string,fy:string|null,docs:Filing[],asOf:number) {
  const unique=new Map<string,Filing>();
  for(const d of docs) {
    if(!d.headline||!(Date.parse(d.disclosed_at)<=asOf)||d.detected_at&&!(Date.parse(d.detected_at)<=asOf))continue;
    const file=(d.pdf_url||d.source_url||"").match(/\d{18}\.pdf$/)?.[0];
    const key=[file??d.headline,d.disclosed_at.slice(0,10),category(d.headline)].join("/");
    if(!unique.has(key))unique.set(key,d);
  }
  const files=Array.from(unique.values());
  return Array.from({length:8},(_,i)=>{
    const start=monthOffset(cut,3*(i-8)),end=monthOffset(start,3);
    const target=fy?monthOffset(fy,3*(i-7)):null;
    const announced=files.filter(d=>{
      const day=new Date(Date.parse(d.disclosed_at)+32400000).toISOString().slice(0,7);
      return day>=start&&day<end;
    });
    const related=target?files.filter(d=>fiscalMonth(d.headline)===target):[];
    return {start,target,announced,related};
  });
}
