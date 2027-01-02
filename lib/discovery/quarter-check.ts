import type {FinancialRecord} from "../../types/financial";
import type {FinancialProvenance} from "../financial-loader";
import {monthOffset} from "./periods";
import {standalone} from "./audit";
const order=["1Q","2Q","3Q","FY"];
export function financialGrid(input:Pick<FinancialRecord,"period"|"quarter"|"sales"|"operating_profit"|"source">[],meta:FinancialProvenance[],cut:string){
 const actual=input.filter(r=>order.includes(r.quarter)&&!/(forecast|guidance|plan)/i.test(r.source)&&/^20\d\d-[01]\d-\d\d$/.test(r.period))
 .map(r=>({...r,ym:monthOffset(r.period,(order.indexOf(r.quarter)-3)*3)})).filter(r=>r.ym<cut).sort((a,b)=>a.ym.localeCompare(b.ym));
 type R=typeof actual[number];
 const data=(r:R,metric:"sales"|"operating_profit")=>{
  const value=r[metric];
  if(value===null||!Number.isFinite(Number(value)))return;
  const tags=meta.filter(m=>m.period===r.period&&m.quarter===r.quarter&&m.metric===metric&&m.source===r.source&&Number(m.value)===Number(value));
  if(!tags.length||tags.some(m=>!["million_yen","millions_jpy"].includes(m.unit??"")))return;
  const scopes=new Set(tags.map(m=>m.accounting_scope));
  const scope=tags[0].accounting_scope;
  return {value:Number(value),unit:"百万円",year:r.period,q:order.indexOf(r.quarter)+1,scope:scopes.size===1&&scope&&["consolidated","non_consolidated"].includes(scope)?scope:""};
 };
 return actual.filter(r=>actual.filter(x=>x.ym===r.ym).length===1).slice(-8).map(r=>{
  const prev=actual.filter(p=>p.period===r.period&&p.ym===monthOffset(r.ym,-3));
  const priorFY=actual.findLast(p=>p.quarter==="FY"&&p.period<r.period);
  const regular=priorFY&&monthOffset(priorFY.period,12)===r.period.slice(0,7);
  const metric=(k:"sales"|"operating_profit")=>{
   const current=data(r,k),last=prev.length===1?data(prev[0],k):undefined;
   return {cumulative:current?.value??null,single:!regular||!current?null:current.q===1?current.value:last?standalone(current,last):null,scope:current?.scope||null};
  };
  return {ym:r.ym,fy:r.period,q:r.quarter,source:r.source,regular:!!regular,sales:metric("sales"),op:metric("operating_profit")};
 });
}
export type FinancialGrid=ReturnType<typeof financialGrid>;
