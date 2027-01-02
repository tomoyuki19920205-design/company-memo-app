"use client";
import {useState} from "react";
import {analyze,type reversePlan,type FocusReport,type Stamp} from "@/lib/discovery/focus";
import {aiReads} from "@/lib/discovery/coverage";
import {safe,type Input} from "@/lib/discovery/research";
const num=(x:number|null|undefined)=>x!=null&&Number.isFinite(x)?x.toLocaleString("ja-JP",{maximumFractionDigits:2}):"—";
const pct=(x:number|null|undefined)=>x!=null&&Number.isFinite(x)?num(x)+"%":"—";
const time=(s:string)=>new Date(s).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo",dateStyle:"short",timeStyle:"short"});
type Trigger=Omit<Stamp,"stage">&{initial:boolean;reentry:boolean;company:string};
type Payload={events:Trigger[];history:FocusReport[];verified:number;unique:number;cut:string};
type Firm={ticker:string;reverse?:ReturnType<typeof reversePlan>;name?:string|null;stage:string;tags:string[];facts?:Input["facts"]};
const labels=["初期45社","新規昇格","再昇格","現在の優先調査"];
const states=["未着手","進行中","暫定・補完待ち","分析完了","理由付き対象外"];
export function FocusTable({rows,open}:{rows:Firm[];open:(t:string)=>void}){
 const [data,set]=useState<Payload>(),[tab,select]=useState(0),[status,message]=useState(""),[order,sort]=useState("待機時間");
 async function refresh(){
  if(status==="照合中")return;
  message("照合中");
  try{
   const r=await fetch("/api/discovery?focus=1",{cache:"no-store"});
   const d=await r.json();
   if(!r.ok||!Array.isArray(d.events)||!Array.isArray(d.history))throw Error();
   set(d);message("");
  }catch{message("優先履歴の取得を保留。通常の探索は利用できます。")}
 }
 const map=new Map(rows.map(x=>[x.ticker,x]));
 const all=data?.events??[];
 const pool=new Set(tab===3?rows.filter(r=>r.stage==="優先調査").map(r=>r.ticker):
  all.filter(x=>tab===0?x.initial:tab===1?!x.initial&&!x.reentry:x.reentry).map(x=>x.ticker));
 const list=[...pool].map(t=>{
  const events=all.filter(y=>y.ticker===t),ev=events.at(-1),firm=map.get(t);
  const h=data!.history.filter(r=>r.ticker===t),entry=h.find(x=>x.model&&x.status==="done");
  const reads=firm?aiReads({facts:firm.facts??null}):[];
  const a=analyze(entry,h),latest=h[0],why=latest?.reason??latest?.uncertain;
  const current=entry&&ev&&Date.parse(entry.at_time)>=Date.parse(ev.frozen)&&(!entry.focusEvent||entry.focusEvent===ev.id);
  const state=latest?.status==="対象外"&&latest.reason&&ev&&Date.parse(latest.at_time)>=Date.parse(ev.frozen)?4:a.complete&&current&&entry===latest?3:h.length?2:reads.length?1:0;
  const start=h.filter(x=>ev&&Date.parse(x.at_time)>=Date.parse(ev.frozen)).at(-1)?.at_time;
  const wait=ev&&!start&&(!reads.length||!ev.initial)?(Date.parse(data!.cut)-Date.parse(ev.frozen))/3600000:null;
  const base=a.rows[1],weak=a.rows[0];
  const up=base?.reverse.find(r=>r.h===3)?.priceReturn,down=weak?.reverse.find(r=>r.h===3)?.priceReturn;
  return {t,firm,ev,events,entry,reads,a,state,wait,up,down,base,why,latest};
 }).sort((a,b)=>order==="待機時間"?(b.wait??-1)-(a.wait??-1):order==="基本余地"?(b.up??-Infinity)-(a.up??-Infinity):(a.down??Infinity)-(b.down??Infinity));
 return <details onToggle={e=>{if(e.currentTarget.open&&!data&&!status)void refresh()}}>
  <summary>優先調査　初期45社と昇格企業を比較</summary>
  <p>調査順と投資評価は別です。株価差は想定PERによる3年後の単純試算で、配当を含みません。</p>
  <button type="button" onClick={refresh}>履歴を再照合</button> {status}
  {data&&<>
   <p>{time(data.cut)} 時点　初期版一致 {data.verified}/45　履歴の実社数 {data.unique}　再昇格 {all.filter(x=>x.reentry).length}回</p>
   {labels.map((label,i)=><button type="button" aria-pressed={tab===i} key={label} onClick={()=>select(i)}>{label}</button>)}
   <p>{list.length}社　{states.map((s,i)=>s+" "+list.filter(x=>x.state===i).length).join(" ／ ")}　初回精読の一覧反映 {list.filter(x=>x.reads.length).length}社</p>
   <label>比較順 <select value={order} onChange={e=>sort(e.target.value)}>{["待機時間","基本余地","弱気下落幅"].map(x=><option key={x}>{x}</option>)}</select></label>
   <div style={{overflowX:"auto",maxWidth:"100%",maxHeight:500}}>
    <table style={{minWidth:1510,fontSize:13,textAlign:"left",tableLayout:"fixed"}}>
    <thead><tr>{["企業・根拠","追跡開始・待機","進捗","優先理由","資料・根拠","基本／弱気","基本営業益と計画差","織込／2倍EPS","材料・実現期","反証・次回","未解決"].map(x=><th key={x}>{x}</th>)}</tr></thead>
    <tbody>{list.map(({t,firm,ev,events,entry,reads,a,state,wait,up,down,base,why,latest})=>{
     const rev=base?.reverse.find(x=>x.h===3);
     const fact=reads[0];
     return <tr key={t}>
      <td><button onClick={()=>open(t)}>{t} {firm?.name??events[0]?.company}</button><br/>{firm?.stage??"現行版未確認"} {entry?.decision}</td>
      <td>{ev?time(ev.frozen):"履歴待ち"}<br/>{wait==null?"—":num(wait)+"時間"+(wait>24?" 超過":"")}<br/>判定版 {events.map(x=>x.id).join(" → ")}</td>
      <td>{states[state]}<br/>累計照合 {a.consecutive}/8期<details><summary>9項目中 {a.checks.filter(x=>x.ok).length} 確認</summary>{a.checks.map(c=><p key={c.name}>{c.name}　{c.label} {c.details}</p>)}</details></td>
      <td>{firm?.tags.join("・")}</td>
      <td>{fact?.sources?.[0]?.title??"精読結果未反映"}<br/>{entry?.evidence?.length??0}箇所</td>
      <td>{pct(up)} ／ {pct(down)}</td><td>{base?num(base.years[0].op)+" ／ "+num(base.guideGap)+" 百万円":"—"}</td>
      <td>{rev?num(rev.flat.eps)+" ／ "+num(rev.double.eps)+" 円":firm?.reverse?<details>
       <summary>条件試算　{num(firm.reverse.choices[0].eps)} ／ {num(2*firm.reverse.choices[0].eps)} 円</summary>
       株価 {num(firm.reverse.price)}円（{firm.reverse.day}）　{firm.reverse.period}の営業益計画 {num(firm.reverse.guide)}百万円（{firm.reverse.date}）。自己株控除後 {num(firm.reverse.shares)}株、営業利益率 {pct(100*firm.reverse.margin)}、純利益／営業益 {pct(100*firm.reverse.ratio)}を固定。希薄化・配当を除外。独自予想は未反映。
       {firm.reverse.choices.map((x,i)=><p key={i}>{i?"同業中央値（"+firm.reverse!.count+"社）":"予想PER据置"} {num(x.per)}倍　維持に必要なEPS {num(x.eps)}円、営業益 {num(x.op)}百万円（計画差 {num(x.op-firm.reverse!.guide)}百万円）。1年後・3年後とも2倍にはEPS {num(2*x.eps)}円、純利益 {num(2*x.net)}百万円、営業益 {num(2*x.op)}百万円、売上 {num(2*x.sales)}百万円。計画EPSからの3年年率 {pct(x.doubleGrowth)}</p>)}
      </details>:"—"}</td>
      <td>{entry?.model?.timing??fact?.path??"—"}</td>
      <td>{latest?.risk??entry?.risk??fact?.risk??"—"} {latest?.due??fact?.review}</td>
      <td>{why??(!firm?"発行体の継続要確認":state===0?"原典確認待ち":state===3?"—":"追加照合")}</td>
     </tr>})}</tbody></table>
   </div>
  </>}
 </details>
}
export function FocusDetail({report,history}:{report:FocusReport;history:FocusReport[]}){
 if(!report.model?.focus&&!report.focusEvent)return null;
 const a=analyze(report,history),m=report.model?.focus;
 return <details open><summary>集中分析　{a.complete?"根拠照合済み":"暫定・補完待ち"}　{a.consecutive}/8期</summary>
 <p>判定版 {report.focusVersion??report.version}　基準株価 {num(a.price)} 円（{report.priceDay??"日付未確認"}）　基準実績 {m?.baseFY??"未確認"}</p>
 {a.checks.map((c,i)=><details key={i}><summary>{i+1}　{c.name}　{c.label}</summary><p>{c.details??"根拠の補完待ち"}</p>
 {m?.checks?.[i]?.refs?.map(n=>{const e=report.evidence?.[n-1],url=e&&safe(e.url);return e&&url?<a key={n} href={url+"#page="+e.page} target="_blank" rel="noopener noreferrer"> 根拠{n} p.{e.page} </a>:null})}</details>)}
 <p>金額は百万円、株価・EPS・普通配当は円。株価維持と2倍は配当を除き、各期の純利益率・株数と出口倍率を固定した逆算です。市場予想ではありません。</p>
 {a.rows.map(r=><div key={r.name}><h4>{r.name}　営業益の会社計画差 {num(r.guideGap)}　EPS年10％以上が3期連続 {r.epsOK?"該当":"非該当"}</h4>
 {r.years.map((y,i)=><p key={i}>{a.periods[i]??(i+1)+"期後"}　売上 {num(y.sales)}　営業益 {num(y.op)}（{pct(100*y.op/y.sales)}）　純利益 {num(y.net)}　EPS {num(y.eps)}　普通配当 {num(y.ordinary)}　FCF {num(y.fcf)}</p>)}
 {r.reverse.map(x=><details key={x.label+x.h}><summary>{x.h}年後　{x.label} {num(x.per)}倍　将来株価 {num(x.future)}円　価格差 {pct(x.priceReturn)}　配当込 {pct(x.totalReturn)}</summary>
 <p>株価維持に必要なEPS {num(x.flat.eps)}円　利益成長率 {pct(x.flat.growth)}　必要営業益 {num(x.flat.op)}　必要売上 {num(x.flat.sales)}　必要営業利益率 {pct(100*x.flat.margin)}</p>
 <p>2倍に必要なEPS {num(x.double.eps)}円　純利益 {num(x.double.net)}　営業益 {num(x.double.op)}　売上 {num(x.double.sales)}　利益率 {pct(100*x.double.margin)}</p>
 {x.required&&<p>配当除外の現在価値 {num(x.present)}円　割引率 {pct(100*m!.discount!)}　必要EPS {num(x.required.eps)}　{m?.discountBasis}</p>}</details>)}
 </div>)}</details>
}
