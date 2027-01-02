"use client";
import {FocusDetail} from "./DiscoveryFocus";
import {AuditIR,CompareIR} from "./DiscoveryIR";
import type {FinancialGrid} from "@/lib/discovery/quarter-check";
import type {Input} from "@/lib/discovery/research";
import { useEffect, useState } from "react";
import { alerts, forecasts, kinds, type Point, type Parallel, type RecordBody, type Event } from "@/lib/discovery/parallel";
import { safe } from "@/lib/discovery/research";
import { finite } from "@/lib/discovery/math";
import { category,quarterGrid,type Filing } from "@/lib/discovery/periods";
import type {Card} from "@/lib/discovery/parallel";

const fmt=(x:unknown)=>finite(x)?x.toLocaleString("ja-JP",{maximumFractionDigits:2}):"—";
const date=(t?:string)=>t?new Date(t).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"}):"未確認";
const pct=(n:number,d:number)=>d?fmt(n*100/d)+"％":"—";
export function ProgressPanel({data,points,read}:{data:Parallel;points:Map<string,Point>;read:number}){
  const list=Array.from(points.values()),target=list.filter(x=>x.target);
  const excluded=data.initial.filter(t=>!points.has(t));
  const count=(tab:string)=>target.filter(x=>x.tabs.includes(tab)).length;
  const total=(index:3|4|5)=>list.reduce((a,x)=>a+(x.card?.[index]??0),0);
  const last=(lane:string)=>date(data.history.find(e=>e.lane===lane&&e.status==="done")?.at_time);
  const source=data.history.filter(e=>e.lane==="source"&&e.status==="done");
  const n=target.filter(x=>!x.initial).length;
  return <section className="d-status">
    <strong>既読の再調査　{count("再調査済み")} / {target.length}社</strong>　残り {count("既読再調査待ち")}社
    （開始時 {data.initial.length} ＋ 一覧等に追加 {n} − 現行対象外 {excluded.length}）
    <div>深掘り待ち {count("深掘り候補")}社　記録あり {count("深掘り記録")}社　原典補完 {source.reduce((a,x)=>a+(x.docs?.length??0),0)}件</div>
    <div>端末の最終成功　補完 {last("source")}　再調査 {last("review")}　深掘り {last("deep")}</div>
    <details><summary>8四半期の資料と確認段階　{date(data.captured)} 集計</summary>
    <p>{data.cut}より前の完了8暦四半期。全{list.length*8}社・期のうち資料を検出した割合。任意開示の空欄には公表なし・対象外も含みます。</p>
    {Object.entries(kinds).map(([k,label])=>{
      const filled=list.reduce((a,x)=>a+(x.card?.[2]?.[k]??0),0);
      return <div key={k}>{label}　{fmt(filled)} 社・期　{pct(filled,list.length*8)}</div>;
    })}
    <p>公表8期すべてに資料あり {list.filter(x=>x.card?.[0]===8).length}社。
      決算対象8期に短信あり {list.filter(x=>x.card?.[1]===8).length}社。決算期変更・基準月未確認は判定保留。</p>
    <p>公式PDF {fmt(total(3))}件　取得照合 {fmt(total(4))}件（{pct(total(4),total(3))}）　抽出 {fmt(total(5))}件（{pct(total(5),total(3))}）。
       一覧の全頁精読率は会社単位で {pct(read,list.length)}。補完・部分比較を精読数には含めません。</p>
    {["定量抽出","全頁精読","8決算期比較","事業・競合","独自予想","継続監視"].map((label,i)=>
      <div key={label}>L{i+1} {label}　{["完了","進行中","部分確認","保留","要再検証","未着手"].map(s=>s+" "+list.filter(x=>x.levels[i]===s).length).join(" ／ ")}</div>)}
    <p>再調査の分母は開始時の対象と一覧・追加結果に到着した企業の和集合。初回の保存から毎時反映まで時差があります。L6の進行中は監視開始、事後成績は検証待ちです。</p>
    {excluded.length>0&&<div>現行一覧外のため保留　{excluded.join("、")}</div>}
    </details>
  </section>;
}

export function Updates({data,open}:{data:Parallel;open:(ticker:string)=>void}){
  return <>{alerts(data.history).map(e=><button key={e.id} onClick={()=>open(e.ticker)}>
    {e.ticker} 仮説{e.decision}　{date(e.at_time)}
  </button>)}</>;
}
export function Levels({point:p}:{point:Point}){
  const c=p.card;
  return <small>{p.state}　{c&&<>公表 {c[0]}/8・決算短信 {c[1]??"—"}/8　</>}
    {p.levels.map((s,i)=>"L"+(i+1)+" "+s).join(" ／ ")}
  </small>;
}
function Estimate({b}:{b:RecordBody}){
  const m=b.model;
  if(!m)return null;
  const models=forecasts(b);
  return <>
    <p>利益寄与と倍率　{m.rationale}</p><p>競合　{m.peer}　寄与時期　{m.timing}　損益分岐　{m.breakEven}</p>
    {m.competitor&&<p><a href={safe(m.competitor.url)??undefined} rel="noopener noreferrer" target="_blank">競合の原典 p.{m.competitor.page} ↗</a>　{m.competitor.finding}　{m.sensitivity}</p>}
    {Array.isArray(m.followups)&&m.followups.map(x=><p key={x.quarters}>{x.quarters}四半期後 {x.asOf}　{x.actual}　価格／配当込み（％）
      自社 {fmt(x.price)}／{fmt(x.total)}　TOPIX {fmt(x.topixPrice)}／{fmt(x.topixTotal)}　見送り群 {fmt(x.controlPrice)}／{fmt(x.controlTotal)}</p>)}
    <p>基準株価 {fmt(b.price==null?null:Number(b.price))} 円（{b.priceDay??"基準日不明"}）。金額は百万円、1株指標は円。分割・株数未確認時は株価比較保留。</p>
    {!models.length&&<p>3期の数値予想は前提の照合待ち</p>}
    {models.map(({a,years,valuation:v,per,normal,peg,growth,income,epsOK,covered})=>
      <details key={a.name} open={a.name==="基本"}>
        <summary>{a.name}　3年後 {fmt(v?.target)}円 ／ 価格差 {fmt(v?.pricePct)}％ ／ 普通配当込み {fmt(v?.totalPct)}％</summary>
        {years.map((y,i)=><div key={i}>{i?"独自予想 "+i+"期後":"基準期"}　売上 {fmt(y.sales)}　営業利益 {fmt(y.op)}
          {i>0&&"（前年差 "+fmt(y.op-years[i-1].op)+"）"}　純益 {fmt(y.net)}　EPS {fmt(y.eps)}　普通配当 {fmt(y.ordinary)}　FCF {fmt(y.fcf)}</div>)}
        <p>1期先PER {fmt(per)}倍　平常PER {fmt(normal)}倍　出口 {fmt(a.exit)}倍　株価維持に必要なEPS成長 {fmt(v?.required[0].growth)}％
       　EPS年率 {fmt(growth)}％　PEG {fmt(peg)} {peg==null?"保留":peg<0.5?"特殊要因点検":peg>=1.5?"持続性点検":""}</p>
        <p>普通配当5％以上かつ毎期営利10％成長 {income?"該当":"未確認・非該当"}　毎期EPS10％成長 {epsOK?"該当":"非該当"}　FCFで配当充足 {covered===null?"未確認":covered?"全期":"不足期あり"}</p>
        <div>前提（比率は小数、株数は百万株）　{[["増収率",a.salesGrowth],["営業利益率",a.margin],["純益換算率",a.netRatio],["株数",a.shares],["配当性向",a.payout],["FCF率",a.fcfMargin]].map(([label,x])=>label+" "+(Array.isArray(x)?x.map(fmt).join("/"):fmt(x))).join("　")}</div>
      </details>)}
  </>;
}
export function Comparison({ticker,inputs}:{ticker:string;inputs?:Input}) {
  const [records,set]=useState<(Event&{body:RecordBody})[]>([]);
  const [info,load]=useState<{ticker:string;files:Filing[];cut:string;card?:Card;financial?:FinancialGrid}>();
  useEffect(()=>{
    const ac=new AbortController();
    fetch("/api/discovery?parallel=1&ticker="+encodeURIComponent(ticker),{signal:ac.signal,cache:"no-store"})
      .then(r=>r.ok?r.json():null).then(d=>{if(!ac.signal.aborted){
        set(d?.history??[]);
        if(d?.cut&&Array.isArray(d.files))load({...d,ticker});
      }}).catch(()=>{});
    return ()=>ac.abort();
  },[ticker]);
  const list=records.filter(e=>e.ticker===ticker);
  const periods=info?.ticker===ticker?quarterGrid(info.cut,info.card?.[6]??null,[
    ...info.files,...list.flatMap(e=>e.body.docs?.map(d=>({headline:d.title,disclosed_at:d.day+"T23:59:59+09:00",pdf_url:d.url}))??[])
  ],Date.now()):[];
  if(!list.length&&!periods.length)return null;
  return <section>
  {info?.ticker===ticker&&<CompareIR code={ticker} inputs={inputs} financial={info.financial??[]} files={info.files} records={list.map(x=>x.body)}/>}
  {!!periods.length&&<details>
    <summary>8期の公表資料・決算対象期の照合</summary>
    <p>開示一覧の直近300件と補完資料。左は公表四半期、右は決算対象月を独立に並べています。未検出には上場前や未公表を含みます。</p>
    {periods.map(p=><details key={p.start}><summary>{p.start}〜　{[...new Set(p.announced.map(d=>kinds[category(d.headline)]??"その他"))].join("・")||"未検出"}
      　／ 決算 {p.target??"基準月未確認"} {p.target?(p.related.length?"短信あり":"未検出"):""}</summary>
      {p.announced.map((d,i)=><div key={i}>{date(d.disclosed_at)}　{d.headline}　検出 {date(d.detected_at)}</div>)}
      {p.related.map((d,i)=><div key={i}>対象期の短信　{d.headline}</div>)}
    </details>)}
  </details>}
  {!!list.length&&<h3>再調査・深掘りと資料補完</h3>}
  {list.map(({id,lane,at_time,body:b},i)=><details key={id} open={i===0}>
    <summary>{date(at_time)}　{{source:"原典補完",review:"再調査",deep:"深掘り"}[lane]}　{b.decision??b.status}</summary>
    {b.reason&&<p>{b.reason}　{b.resume}　再試行目安 {date(b.retry)}</p>}
    {b.docs?.map(d=><p key={d.digest}><a href={safe(d.url)??undefined} target="_blank" rel="noopener noreferrer">{d.day} {d.title} ↗</a>
     　{d.total}頁抽出　{d.supersedes?"差替え":"追加"}　版 {d.digest.slice(0,12)}</p>)}
    {b.decision&&<>
      <p>旧仮説 {date(b.previousAt)}　{b.before}</p><p>比較結果　{b.delta}</p>
      <p>利益要因　{b.driver}</p><p>未確認　{b.uncertain}　訂正・照合　{b.check}</p>
      {b.evidence?.map((e,k)=><p key={k}><a href={safe(e.url)?e.url+"#page="+e.page:undefined} target="_blank" rel="noopener noreferrer">原典 p.{e.page}/{e.total} ↗</a>　{e.finding}　版 {e.digest.slice(0,12)}</p>)}
      <Estimate b={b}/>
      <FocusDetail report={{...list[i],...b}} history={list.map(x=>({...x,...x.body}))}/>
      <AuditIR b={b} at={at_time}/>
      <p>反証条件　{b.risk}</p><p>次回 {b.due}　{b.next}</p>
      <small>基準版 {b.version} ／ 旧仮説 {b.previousKey} ／ 受領 {date(b.priority?.since)}　{b.priority?.early?"早期候補":""}　{b.priority?.correction?"直近修正あり":""}　20日騰落 {b.priority?.r20??"—"}％</small>
    </>}
  </details>)}</section>;
}
