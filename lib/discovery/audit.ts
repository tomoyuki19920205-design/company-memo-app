import {forecasts,type RecordBody} from "./parallel";
export function inspect(b:RecordBody,asOf:string){
 const errors:string[]=[],pending:string[]=[],m=b.model;
 const refs=b.evidence??[];
 if(refs.length<2||refs.length>16||new Set(refs.map(r=>r.digest)).size<2)errors.push("比較原典不足");
 if(refs.some(x=>!Number.isInteger(x.page)||!Number.isInteger(x.total)||x.page<1||x.page>x.total||x.total>80||!/^[a-f0-9]{64}$/.test(x.digest)||!x.finding))errors.push("引用範囲・版の不整合");
 if(b.priceDay&&b.priceDay>new Date(Date.parse(asOf)+32400000).toISOString().slice(0,10))errors.push("株価基準日が判定後");
 if(b.previousAt&&Date.parse(b.previousAt)>Date.parse(asOf))errors.push("旧仮説が判定後");
 if(!b.risk||!b.next||!b.due)errors.push("反証・次回条件不足");
 if(!b.comparedMonths||new Set(b.comparedMonths).size<8)pending.push("8決算期の比較");
 if(!m)return {errors,pending,scenarios:[]};
 if(m.mode==="threshold")pending.push("損益分岐点のみ・評価額未算出");
 if(!m.peer||/未確認|不明/.test(m.peer))pending.push("競合倍率");
 if(!m.breakEven||!m.rationale||!m.timing)errors.push("前提・時期不足");
 const fc=forecasts(b);
 if(m.mode==="range"&&fc.length!==3)errors.push("3年シナリオの計算不能");
 if(m.mode==="range"&&(!m.splitChecked||!b.priceDay||!(Number(b.price)>0)))pending.push("分割・株価照合");
 if(fc.some(x=>x.covered===null))pending.push("配当原資未検証");
 if(fc.some(x=>x.covered===false))pending.push("FCF不足");
 if(fc.some(x=>!x.normal))pending.push("平常利益未検証");
 const scenarios=fc.map(x=>{
  const years=x.years.slice(1).map((y,i)=>{
   const base=x.years[i];
   const g=(val:number,prior:number)=>prior>.01?(val/prior-1)*100:null;
   const opGrowth=g(y.op,base.op),epsGrowth=g(y.eps,base.eps);
   return {...y,opGrowth,epsGrowth,growthPass:opGrowth!==null&&opGrowth>=10-1e-8};
  });
  const yieldPct=Number(b.price)>0&&m.splitChecked&&b.priceDay&&years[0].ordinary!==null?years[0].ordinary/Number(b.price)*100:null;
  const lowProfit=x.years.some(y=>y.eps<=.01||y.op<=.01||y.net<=.01);
  const peg=lowProfit||!x.growth||x.growth<=.1||!x.per?null:x.per/x.growth;
  if(peg!==null&&x.peg!==null&&Math.abs(peg-x.peg)>1e-6)errors.push("PEGの再計算差");
  const income=yieldPct!==null&&yieldPct>=5&&years.every(y=>y.growthPass);
  return {name:x.a.name,years,per:x.per,peg,band:peg===null?"保留":peg<.5?"0.5未満":peg>=1.5?"1.5以上":"中間",income,yieldPct,covered:x.covered,valuation:x.valuation};
 });
 return {errors,pending,scenarios};
}
export function standalone(cur:{value:number;scope:string;unit:string;year:string;q:number},prev:typeof cur){
 if(!cur.scope||!cur.unit||!cur.year||cur.year!==prev.year||cur.scope!==prev.scope||cur.unit!==prev.unit||cur.q!==prev.q+1||cur.q<2||cur.q>4)return null;
 return cur.value-prev.value;
}
