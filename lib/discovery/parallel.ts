import { aiReads } from "./coverage";
import { finite, value } from "./math";
import type { Version } from "./research";
import {monthOffset} from "./periods";

type Rate = number | (number|null)[] | null;
type Year = {sales:number;op:number;net:number;eps:number;ordinary:number|null;fcf:number|null};
type Assumptions = {name:string; salesGrowth:Rate; margin:Rate; netRatio:Rate; shares:Rate; payout:Rate; exit:number; fcfMargin:Rate};
export type Model = {
  focus?:import("./focus").Focus;
  mode:"threshold"|"range"; base?:Year; scenarios?:Assumptions[]; splitChecked?:boolean; pegEligible?:boolean;
  normalEPS?:number; peer:string; timing:string; rationale:string; breakEven:string;
  competitor?:{url:string;page:number;finding:string}; sensitivity?:string;
  followups?:{quarters:number;asOf:string;actual:string;price:number;total:number;topixPrice:number;topixTotal:number;controlPrice:number;controlTotal:number}[];
};
export type RecordBody = {
  status:string; decision?:string; before?:string; delta?:string; driver?:string; risk?:string; check?:string;
  due?:string; next?:string; uncertain?:string; reason?:string; resume?:string; retry?:string;
  model?:Model; previousKey?:string; previousAt?:string; version?:number; price?:string; priceDay?:string;
  docs?:{title:string;url:string;day:string;digest:string;total:number;supersedes?:string}[];
  evidence?:{url:string;page:number;total:number;finding:string;digest:string;fiscal?:string;complete?:boolean;family?:string}[];
  comparedMonths?:string[];
  priority?:{early:boolean;correction:boolean;r20:string;since:string};
};
export type Event = {id:string;ticker:string;at_time:string;lane:"deep"|"review"|"source";basis:string};
export type Card = [number,number|null,Record<string,number>,number,number,number,string|null,boolean,number,boolean];
export type Parallel = {initial:string[];cut:string;captured:string;cards:Record<string,Card>;history:(Event&RecordBody)[]};
export const kinds:Record<string,string> = {earnings:"短信",revision:"修正・訂正",briefing:"説明・月次",plan:"計画・報告",change:"経営・再編",return:"還元・資本"};
export const extraTabs = ["既読再調査待ち","1〜2ページのみ","比較資料不足","深掘り候補","深掘り記録","再調査済み","仮説撤回・要再検証","普通配当と連続増益"];
const rate=(v:Rate,i:number)=>Array.isArray(v)?v[i]:v;
const positive=(x:unknown):x is number=>finite(x)&&x>0;
export function forecasts(b:RecordBody, thresholds={yield:0.05,growth:0.1}) {
  const m=b.model, p=Number(b.price);
  if(!m || m.mode!=="range" || !Array.isArray(m.scenarios) || m.scenarios.length!==3 || !m.base) return [];
  const base=m.base;
  if(!positive(base.sales)||![base.op,base.net,base.eps].every(finite)) return [];
  const out=[];
  for(let k=0;k<3;k++){
    const a=m.scenarios[k];
    if(!a || a.name!==["弱気","基本","強気"][k]) return [];
    const years=[base];
    for(let i=0;i<3;i++){
      const g=rate(a.salesGrowth,i),margin=rate(a.margin,i),ratio=rate(a.netRatio,i),shares=rate(a.shares,i),
        payout=rate(a.payout,i),cash=rate(a.fcfMargin,i);
      if(!finite(g)||g<=-1||!finite(margin)||!finite(ratio)||!positive(shares)) return [];
      const sales=years[i].sales*(1+g),op=sales*margin,net=op*ratio,eps=net/shares;
      if(![sales,op,net,eps].every(finite)) return [];
      years.push({sales,op,net,eps,ordinary:finite(payout)&&payout>=0&&eps>=0?eps*payout:null,fcf:finite(cash)?cash*sales:null});
    }
    const comparable=positive(p)&&!!b.priceDay&&m.splitChecked===true;
    const f=years.slice(1), per=comparable&&f[0].eps>0.01?p/f[0].eps:null;
    const normal=comparable&&positive(m.normalEPS)?p/m.normalEPS:null;
    const growth=m.pegEligible===true&&years.every(y=>y.eps>0.01)?100*(Math.cbrt(years[3].eps/base.eps)-1):null;
    const peg=per!==null&&growth!==null&&growth>0.1?per/growth:null;
    const paid=f.every(y=>finite(y.ordinary))?f.reduce((sum,y)=>sum+y.ordinary!,0):null;
    const valuation=comparable?value(p,base.eps,years[3].eps,a.exit,paid,0):null;
    const grows=(field:"eps"|"op")=>f.every((yr,i)=>years[i][field]>0&&yr[field]/years[i][field]>=1+thresholds.growth-1e-9);
    const income=comparable&&finite(f[0].ordinary)&&f[0].ordinary/p>=thresholds.yield&&grows("op");
    const covered=f.every(y=>finite(y.fcf)&&finite(y.ordinary))?
      f.every((y,i)=>y.fcf!>=y.ordinary!*Number(rate(a.shares,i))):null;
    out.push({years,per,normal,peg,growth,valuation,income,epsOK:grows("eps"),covered,a});
  }
  return out;
}

type Company=Pick<Version,"tags"|"stage"|"ticker">&Pick<Version["body"],"facts">;
export function progress(rows:Company[], d:Parallel, today:string) {
  const groups=new Map<string,Parallel["history"]>();
  for(const e of d.history) {
    if(!groups.has(e.ticker)) groups.set(e.ticker,[]);
    groups.get(e.ticker)!.push(e);
  }
  const initial=new Set(d.initial);
  const points=rows.map(r=>{
    const card=d.cards[r.ticker], events=groups.get(r.ticker)??[], reads=aiReads(r);
    const work=events.filter(e=>e.lane!=="source"), done=work.find(e=>e.status==="done");
    const model=work.find(e=>e.model&&e.status==="done");
    const target=initial.has(r.ticker)||!!r.facts?.length||!!work.length;
    const early=r.tags.some(x=>["経営転換","還元予兆","供給不足","海外先行"].includes(x));
    const deep=target&&(early||r.stage==="優先調査"||!!model||!!r.facts?.some(f=>["経営転換","還元予兆","海外先行","供給不足","損益転換","業績急変"].includes(f.axis)));
    const short=reads.length>0&&reads.every(f=>/^AI原典精読 [12]ページ/.test(f.scope));
    const expired=!!done&&(!!done.due&&done.due<today || work[0].basis!==done.basis ||
      (Date.parse(done.at_time)<Date.parse(d.cut+"T00:00:00+09:00")) ||
      events.some(e=>e.lane==="source"&&e.status==="done"&&e.at_time>done.at_time));
    const rerun=expired||done?.decision==="撤回";
    const compare=!!done&&!expired;
    const fc=model?forecasts(model):[];
    const months=new Set(done?.comparedMonths);
    const eight=card?.[1]===8&&card[6]&&Array.from({length:8},(_,i)=>monthOffset(card[6]!,i*-3)).every(m=>months.has(m));
    const competitor=model?.model?.competitor;
    const peerChecked=!!model?.model?.sensitivity&&!!competitor?.finding&&competitor.page>0&&/^https:\/\//.test(competitor.url);
    const actuals=model?.model?.followups??[];
    const checked=Array.isArray(actuals)&&[2,4,8].every(q=>actuals.some(x=>x.quarters===q&&x.asOf<=today&&!!x.actual&&
      !!model&&x.asOf.slice(0,7)>=monthOffset(model.at_time,3*q)&&
      [x.price,x.total,x.topixPrice,x.topixTotal,x.controlPrice,x.controlTotal].every(finite)));
    const state=!target?"初回待ち":expired?"要再検証":compare?"再調査済み":work.length?"補完待ち":"未着手";
    const levels=[card?.[7]?"完了":card?"部分確認":"保留",reads.length?"完了":r.facts?.length?"部分確認":"未着手",
      expired?"要再検証":eight?"完了":done?"部分確認":work.length?"保留":"未着手",
      model?(expired?"要再検証":peerChecked?"完了":"部分確認"):work.some(e=>e.lane==="deep")?"保留":"未着手",
      model?(expired?"要再検証":fc.length&&fc.every(x=>x.valuation&&x.normal&&x.per)?"完了":"部分確認"):"未着手",
      done?(rerun?"要再検証":checked?"完了":"進行中"):"未着手"];
    const matches=[target&&!compare,short,card?.[1]!==8||!card?.[8],deep&&(!model||expired),!!model,compare,rerun,!!fc[1]?.income];
    return {ticker:r.ticker,card,events,initial:initial.has(r.ticker),target,state,done,model,deep,levels,
      tabs:extraTabs.filter((_,i)=>matches[i])};
  });
  return new Map(points.map(x=>[x.ticker,x]));
}
export type Point=ReturnType<typeof progress> extends Map<string,infer P>?P:never;
export function alerts(history:Parallel["history"]) {
  const seen=new Set<string>();
  return history.filter(e=>{
    const key=[e.ticker,e.previousKey,e.decision].join("/");
    if(e.status!=="done"||!["強化","弱化","撤回"].includes(e.decision??"")||seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0,6);
}
