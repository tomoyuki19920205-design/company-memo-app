import {bridge,type Basis} from "./bridge";
import type {Input} from "./research";
import {forecasts, type Event,type RecordBody} from "./parallel";
import {inspect} from "./audit";
import {monthOffset} from "./periods";
export const baseline="2027-01-02T06:39:30.000Z";
export const items=["8四半期の決算比較","経営方針・還元","製品KPI・原価感応度","国内外の競合","3期の独自予想","3ケースの理論株価","織り込み逆算","2倍の条件","反証・監視"];
export type Stamp={id:number;ticker:string;frozen:string;stage:string};
export type Seed={ticker:string;company:string;id:number};
export type FocusReport=Event&RecordBody&{focusEvent?:number;focusVersion?:number};
export type Case={label:string;details:string;refs:number[]};
export type Focus={baseFY?:string;checks?:Case[];verified?:boolean;guide?:number;discount?:number;discountBasis?:string;driverBridge?:string[];shareBasis?:string};
export function transitions(seed:Seed[],versions:Stamp[]){
 const seen=new Set<number>(),prev=new Map<string,string>();
 const events=seed.map(s=>({...s,frozen:baseline,initial:true,reentry:false}));
 const known=new Set(seed.map(s=>s.ticker));
 const sorted=versions.slice().sort((a,b)=>Date.parse(a.frozen)-Date.parse(b.frozen)||a.id-b.id);
 for(const v of sorted){
  if(seen.has(v.id))continue;
  seen.add(v.id);
  const prior=prev.get(v.ticker);
  if(Date.parse(v.frozen)>Date.parse(baseline)&&v.stage==="優先調査"&&prior!=="優先調査"){
   events.push({...v,initial:false,reentry:known.has(v.ticker),company:""});
   known.add(v.ticker);
  }
  prev.set(v.ticker,v.stage);
 }
 const last=sorted.at(-1);
 return {events,cursor:last?[last.frozen,last.id]:null,unique:known.size};
}
// A conditional screen based on verified disclosures. Never counted as an AI forecast.
export function reversePlan(row:Input,basis:Basis,units?:{period:string;date:string;eps:number|null;shares?:number;treasury?:number}|null){
 const plan=bridge(row,basis),p=row.price,entries=basis?.entries;
 if(!plan||!p||p<=0||!row.per||!units||!entries||!basis.period||units.period!==basis.period||
    units.date!==entries.eps?.date||!Number.isFinite(units.eps)||!units.eps||Math.abs(units.eps-plan.eps)>.01||
    !row.price_as_of||row.price_as_of<units.date||!Number.isSafeInteger(units.shares)||!Number.isSafeInteger(units.treasury)||
    !(units.shares!>units.treasury!&&units.treasury!>=0)||/銀行|証券|保険|その他金融/.test(row.sector))return;
 const op=entries.operating_profit,net=entries.net_income,sales=entries.sales;
 if(!op?.value||!net?.value||!sales?.value||[op,net,sales].some(e=>!Number.isFinite(e.value)||e.split||e.id!==entries.eps!.id||e.date!==units.date||!(e.value!>0)))return;
 const shares=units.shares!-units.treasury!,ratio=net.value/op.value,margin=op.value/sales.value;
 if(Math.abs(plan.eps*shares/net.value-1)>.02||ratio>1.5||margin>1)return;
 const choices=[row.per,plan.median].map(per=>{
  const eps=p/per,need=eps*shares/1e6;
  return {per,eps,net:need,op:need/ratio,sales:need/ratio/margin,growth:100*(Math.cbrt(eps/plan.eps)-1),
   doubleGrowth:100*(Math.cbrt(2*eps/plan.eps)-1)};
 });
 return {shares,margin,ratio,count:basis.count,date:units.date,period:basis.period,day:row.price_as_of,price:p,eps:plan.eps,guide:op.value/1e6,choices};
}
export function analyze(b?:FocusReport,history:FocusReport[]=[]){
 const m=b?.model,focus=m?.focus,price=Number(b?.price);
 const scenarios=b?forecasts(b):[],scan=b?inspect(b,b.at_time):null;
 const date=focus?.baseFY;
 const periods=date&&/^20\d\d-(?:0[1-9]|1[012])$/.test(date)?[1,2,3].map(i=>monthOffset(date,i*12)):[];
 const seen=new Set<string>(),quarters=new Set<string>(),decks=new Set<string>();
 for(const r of [...history,...(b?[b]:[])]){
  if(b&&Date.parse(r.at_time)>Date.parse(b.at_time))continue;
  for(const e of r.evidence??[]){
   const key=e.digest+"."+e.page;
   if(seen.has(key)||!e.complete||!e.fiscal||!/^20\d\d-(?:0[1-9]|1[012])/.test(e.fiscal))continue;
   seen.add(key);
   if(e.family==="earnings")quarters.add(e.fiscal.slice(0,7));
   if(e.family==="briefing")decks.add(e.fiscal.slice(0,7));
  }
 }
 const end=[...quarters].sort().at(-1);
 const consecutive=end?Array.from({length:8},(_,i)=>monthOffset(end,-3*i)).filter(x=>quarters.has(x)).length:0;
 const validPrice=price>0&&Number.isFinite(price)&&!!b?.priceDay&&m?.splitChecked===true&&!scan?.errors.length;
 const rows=scenarios.map((s,k)=>{
  const years=s.years.slice(1);
  const reverse=[0,2].flatMap(i=>{
   const y=years[i],h=i+1;
   if(!validPrice||y.op<=0||y.sales<=0||y.eps<=.01||y.net<=0||s.a.exit<=0)return [];
   const shares=y.net/y.eps,ratio=y.net/y.op,margin=y.op/y.sales;
   const cash=years.slice(0,h).every(z=>z.ordinary!=null)?years.slice(0,h).reduce((sum,z)=>sum+z.ordinary!,0):null;
   const discount=focus?.discount,rate=discount!=null&&discount>0&&discount<1&&focus?.discountBasis?discount:null;
   const baseEPS=s.years[0].eps;
   const fixed=baseEPS>.01?price/baseEPS:0;
   return [s.a.exit,fixed].flatMap((per,j)=>{
    if(!(per>0&&Number.isFinite(per)))return [];
    const future=y.eps*per;
    const conditions=(target:number)=>{
     const eps=target/per,net=eps*shares,op=net/ratio;
     return {eps,net,op,sales:op/margin,margin:op/y.sales,growth:baseEPS>.01?100*((eps/baseEPS)**(1/h)-1):null};
    };
    return [{h,per,label:j?"実績PER据置":"想定PER",future,priceReturn:100*(future/price-1),totalReturn:cash===null?null:100*((future+cash)/price-1),
     present:rate?future/(1+rate)**h:null,flat:conditions(price),double:conditions(2*price),
     required:rate?conditions(price*(1+rate)**h):null}];
   });
  });
  return {years,name:s.a.name,reverse,epsOK:s.epsOK,guideGap:focus?.guide!=null?years[0].op-focus.guide:null,summary:scan?.scenarios[k]};
 });
 const checks=items.map((name,i)=>{
  const c=focus?.checks?.[i];
  const linked=!!c?.details&&Array.isArray(c.refs)&&c.refs.length>0&&c.refs.every(n=>Number.isInteger(n)&&!!b?.evidence?.[n-1]);
  const acceptable=linked&&["確認","適用外・代替検証"].includes(c?.label??"");
  return {name,details:c?.details,linked,label:acceptable?c!.label:"追加確認",ok:acceptable};
 });
 const complete=!!(focus?.verified&&b?.status==="done"&&b.decision&&b.due&&b.due>=new Date(Date.now()+32400000).toISOString().slice(0,10)&&
  checks.every(c=>c.ok)&&consecutive===8&&focus.driverBridge?.length===3&&focus.shareBasis&&periods.length===3&&
  rows.length===3&&rows.every(r=>r.reverse.some(x=>x.h===3)&&r.reverse.some(x=>x.h===1))&&validPrice&&
  !scan?.pending.some(x=>x!=="8決算期の比較")&&m?.competitor?.finding&&m.sensitivity&&b.next&&b.risk);
 return {rows,checks,complete,periods,consecutive,readDecks:decks.size,price,validPrice,scan};
}
