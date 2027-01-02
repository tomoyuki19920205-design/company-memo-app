"use client";
import {safe, type Fact, type Input} from "@/lib/discovery/research";
import {inspect} from "@/lib/discovery/audit";
import {type FinancialGrid} from "@/lib/discovery/quarter-check";
import {type RecordBody} from "@/lib/discovery/parallel";
import {monthOffset,type Filing} from "@/lib/discovery/periods";
import decks from "@/lib/discovery/ir-decks.json";
import selections from "@/lib/discovery/ir-selections.json";

const fmt=(v:number|null|undefined)=>v!=null&&Number.isFinite(v)?v.toLocaleString("ja-JP",{maximumFractionDigits:2}):"—";
const enabled=process.env.NEXT_PUBLIC_DISCOVERY_IR_DISABLED!=="1";
export function irMatch(f:Fact){
 return enabled&&f.key?.startsWith("ai-")&&f.scope?.startsWith("AI原典精読 ")?selections.find(x=>x.key===f.key&&x.ticker===f.ticker&&f.scope.startsWith("AI原典精読 "+x.total+"ページ")&&f.sources.some(s=>s.url===x.url)):undefined;
}
export function IRLead({facts,small=false}:{facts:Input["facts"];small?:boolean}){
 if(!enabled)return null;
 return <>{facts?.map(f=>{
  const m=irMatch(f);if(!m)return null;
  if(small)return <div key={f.key}><strong>説明資料　{m.period}</strong>　{m.total}頁精読・選別 {m.score}点<br/>{m.why.join(" ／ ")}</div>;
  const at=f.sources.find(x=>x.url===m.url)?.at.match(/(?:p[.．]?\s*|第)(\d{1,2})/i)?.[1];
  return <details key={f.key} open><summary>公式IR　{m.period}　全{m.total}頁精読</summary>
   {at&&Number(at)>0&&Number(at)<=m.total&&<a href={m.url+"#page="+at} target="_blank" rel="noopener noreferrer">仮説の根拠 p.{at} ↗</a>}
   <p>選別 {m.score}/100　{m.why.join("・")}　{m.direction}（再集計・検証中）</p>
   <p>{["新規性","影響","具体性","仮説更新","信頼度","比較"].map((k,i)=>k+" "+m.parts[i]).join(" ／ ")}</p>
   <div>重点箇所 {m.focus.map(x=><span key={x.page} style={{display:"inline-block",marginRight:12}}>
    {x.old&&m.reference&&<><a href={m.reference+"#page="+x.old} target="_blank" rel="noopener noreferrer">比較 p.{x.old}</a> → </>}
    <a href={m.url+"#page="+x.page} target="_blank" rel="noopener noreferrer">p.{x.page} ↗</a>
    {x.old?" 類似度 "+Math.round(100*x.confidence)+"%":""}</span>)}</div>
   <small>機械選別は読む順の参考です。比較元は期や集計範囲が異なる場合があります。判定版 {m.version} ／ 原本 {m.digest.slice(0,12)}</small>
  </details>;
 })}</>;
}
const cols=["短信","説明","質疑","補足","中計","訂正"];
const kind=(s:string)=>/訂正|差替/.test(s)?5:/質疑|書き起こし/.test(s)?2:/中期経営|中計/.test(s)?4:/補足|データブック/.test(s)?3:/決算短信/.test(s)?0:/決算説明|説明会/.test(s)?1:-1;
function announcedPeriod(s:string){
 const v=s.normalize("NFKC").replace(/\s/g,"");
 const m=v.match(/(20\d\d)年(0?[1-9]|1[0-2])月期/);
 if(!m||/変則|決算期変更/.test(v))return "";
 const delta=/第1四半期|1Q/.test(v)?-9:/中間|第2四半期|2Q/.test(v)?-6:/第3四半期|3Q/.test(v)?-3:/通期|月期決算/.test(v)?0:null;
 return delta===null?"":monthOffset(m[1]+"-"+m[2].padStart(2,"0"),delta);
}
export function CompareIR({financial,inputs,files,records,code}:{code:string;financial:FinancialGrid;inputs?:Input;files:Filing[];records:RecordBody[]}){
 if(!enabled||!financial.length)return null;
 const facts=inputs?.facts??[];
 const sources=facts.flatMap(f=>f.sources.map(s=>({...s,f,period:irMatch(f)?.period??announcedPeriod(s.title)})));
 const complete=new Set(sources.filter(s=>irMatch(s.f)).map(s=>s.period));
 const covered=financial.filter(r=>r.sales.cumulative!==null&&r.op.cumulative!==null).length;
 const count=financial.filter(r=>complete.has(r.ym)).length;
 const ticker=code;
 const available=decks.filter(x=>x.t===ticker&&financial.some(r=>r.ym===x.ym));
 const changes=available.filter(x=>x.revision);
 return <details open><summary>決算期ごとの照合　累計実績 {covered}/8期　説明資料の全頁記録 {count}/8期</summary>
 {available.length>0&&<p>説明資料の原本取得 {new Set(available.map(x=>x.ym)).size}/8期。表の照合は全頁精読に含めません。</p>}
 {changes.map(x=><p key={x.digest}>後日検証　{x.day}の資料で通期営業利益予想が{x.revision!.prior}公表の{fmt(x.revision!.before)}億円から{fmt(x.revision!.after)}億円に変更。<a href={x.url+"#page="+x.revision!.page} target="_blank" rel="noopener noreferrer">旧予想との比較 p.{x.revision!.page}</a>　当初の仮説は公表時点のまま保存しています。</p>)}
 <p>単位は百万円。累計と単独を分け、単位・連結範囲・決算期を確認できない差分は保留しています。資料の空欄は未確認です。</p>
 <div style={{maxWidth:"100%",overflowX:"auto"}}><table style={{minWidth:920,fontSize:13,whiteSpace:"nowrap"}}>
 <thead><tr>{["決算対象","累計売上","累計営業益","単独営業益",...cols,"受注・KPI","方針・証拠","確認状況"].map(x=><th key={x}>{x}</th>)}</tr></thead>
 <tbody>{financial.map(r=>{
 const refs=sources.filter(s=>s.period===r.ym);
 const deck=available.find(x=>x.ym===r.ym);
 const checked=deck?.values&&r.sales.cumulative!=null&&r.op.cumulative!=null?
  (Math.trunc(r.sales.cumulative/100)===deck.values[0]&&Math.trunc(r.op.cumulative/100)===deck.values[1]?"億円表示一致":"表示差要確認"):
  deck?.page?"単位要確認":"";
 const found=files.filter(d=>announcedPeriod(d.headline)===r.ym);
 const evidence=records.flatMap(b=>b.evidence??[]).filter(e=>e.fiscal?.slice(0,7)===r.ym);
 const kpi=inputs?.orders?.filter(x=>x.period?.slice(0,7)===r.ym)??[];
 return <tr key={r.ym}><th>{r.ym} {r.q}</th><td>{fmt(r.sales.cumulative)}</td><td>{fmt(r.op.cumulative)}</td><td>{fmt(r.op.single)}</td>
 {cols.map((label,i)=>{
 const src=refs.find(s=>kind(s.title)===i);
 return <td key={label}>{src?<a href={safe(src.url)??undefined} target="_blank" rel="noopener noreferrer">{src.at.slice(0,18)}</a>:i===1&&deck?<a title={deck.day+" "+deck.digest.slice(0,12)} href={deck.url+(deck.page?"#page="+deck.page:"")} target="_blank" rel="noopener noreferrer">{deck.page?"表 p."+deck.page:"原本"}</a>:found.some(x=>kind(x.headline)===i)?"検出":"—"}</td>})}
 <td>{kpi.slice(0,2).map(x=>x.metric+" "+fmt(x.value)+x.unit).join(" / ")||"—"}</td>
 <td>{refs[0]?.f.axis??(evidence.length?evidence.length+"箇所":"—")}</td><td>{complete.has(r.ym)?"説明精読":evidence.length?"一部照合":r.op.scope?"数値のみ":"範囲要確認"} {checked}</td></tr>
 })}</tbody></table></div></details>;
}
export function AuditIR({b,at}:{b:RecordBody;at:string}){
 if(!enabled||!b.decision)return null;
 const result=inspect({...b,comparedMonths:[...new Set(b.evidence?.filter(e=>e.complete&&e.family==="earnings"&&e.fiscal).map(e=>e.fiscal!.slice(0,7)))]},at);
 return <details><summary>調査の機械監査　{result.errors.length?"要修正":result.pending.length?"追加照合待ち":"原典確認待ち"}</summary>
 <p>{[...result.errors,...result.pending].join(" ／ ")||"形式検査を通過"}。図表と数値の意味は別途照合します。</p>
 {result.scenarios.map(x=><div key={x.name}><strong>{x.name}</strong>　営業増益率 {x.years.map(y=>fmt(y.opGrowth)).join(" / ")}％　EPS増加率 {x.years.map(y=>fmt(y.epsGrowth)).join(" / ")}％　普通配当利回り {fmt(x.yieldPct)}％　PEG {fmt(x.peg)}（{x.band}）</div>)}</details>;
}
