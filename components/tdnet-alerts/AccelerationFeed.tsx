"use client";
import React, { useEffect, useId, useRef, useState } from "react";
import { createSupabaseBrowser } from "@/lib/supabase-browser";
import { filingLink, countTodayPublished, jstDayWindow, uniqueCards, validDetail, type AnalysisSummary, type AnalysisDetail, type DisclosureNotice } from "@/lib/opacc-v2";
import { verifiedPDFLink } from "@/lib/opacc-pdf-links";

// Keep document metadata for the verified PDF link, never in the reading text.
function readingText(s: string) {
  return s.replace(/【(?:会社資料の事実|原本からの計算|AIの推測|検証未了)】/g,"")
    .replace(/[\[［][^］\]\n]*(?:p\s*[.．]\s*\d+|\d{14}|S\d+)[^］\]\n]*[］\]]/gi,"")
    .replace(/(?:開示ID|資料ID|source_id)?\s*[:：]?\s*(?:\d{14}|\bS\d+\s+p[.．]\d+)|\bp[.．]\s*\d+|第?\d+\s*(?:ページ|頁)/gi,"")
    .replace(/^(?:推論|推測)[：:]\s*/,"").replace(/\s+/g," ").trim();
}
function lead(card: AnalysisSummary) {
  const text=readingText(card.factor);
  const first=text.length<=80 ? text : text.match(/^[^。]+。/)?.[0] ?? text;
  if(first.startsWith(card.company_name+"の")) {
    return first.replace(/^[^、。]{1,45}年\d+月期[1-4]Qは、/,"");
  }
  return first;
}
function periodLabel(card: AnalysisSummary) {
  const p = card.period;
  return p.fy_end.replace(/^(\d{4})-0?(\d{1,2})-\d{2}$/, "$1年$2月")+"期 "+p.quarter+"Q";
}
function tag(card: AnalysisSummary) {
  const c=card.calculation;
  return c.recovery_kind ? c.classification : "加速 ＋"+Number(c.verified_acceleration_pt).toFixed(1)+"pt";
}

// The first releases predate the brief. Select whole sentences only, without
// inventing a missing view on guidance or re-running the model.
function earlierBrief(d: AnalysisDetail) {
  const sections=d.analysis.sections;
  function sentences(title: RegExp) {
    return sections.filter(s=>title.test(s.heading)).flatMap(s=>s.paragraphs)
      .flatMap(p=>readingText(p).match(/[^。]+。/g) ?? [])
      .map(s=>s.trim().replace(/^推論：/,""))
      .filter(s=>s.length>=12 && s.length<=108 && !/百万円|千円|→|検算済み|算定不可|未検証|[0-9]+\.\d{4}/.test(s));
  }
  const first=(lines:string[], pattern:RegExp)=>lines.find(line=>pattern.test(line)) ?? "";
  const reasons=sentences(/^営業|^加速理由|^結論/);
  const business=sentences(/^事業別/);
  const future=sentences(/^今後|^持続性/);
  const risk=sentences(/^上振れ/);
  const next=sentences(/^次回/);
  const why=first(business,/伸びが.*上回った/) || first(business,/過去最高|主力/) ||
    first(reasons,/主因は|背景に|会社は|粗利.*上回った/) || reasons[0] || "";
  const margin=first(reasons,/粗利.*販管費.*上回った/);
  const outlook=first(future,/受注残.*下支え|会社は次|利益水準の維持|会社は.*計画/) || future[0] || "";
  const check=sections.find(s=>s.heading.startsWith("通期予想の検算表"))?.paragraphs.join("") ?? "";
  const quarters=check.match(/残り([1-3])四半期合計/);
  const growth=check.match(/必要営業利益YoY：(-?\d+(?:\.\d+)?)%/);
  const plan=quarters && growth && Number(growth[1])<0 && Number(growth[1])>-100 && Number(growth[1])<=-0.1
    ? "残り"+Number(quarters[1])*3+"カ月の営業利益は、前年同期を約"+Math.abs(Number(growth[1])).toFixed(1)+"％下回っても通期計画に届く。"
    : first(sentences(/^通期会社予想/),/計画達成|据え置|必要利益率/);
  const signal=first(future,/受注は.*前年同期比/);
  const watch=first(next,/追い|注目|確認したい/) || next[0] || first(future,/次は|確認したい/) || first(future,/持続には/);
  return {
    driver:why.replace(/^営業利益YoYが[^。]*加速した主因は/,"主因は")+(margin!==why ? margin : ""),
    outlook,
    plan:plan+first(risk,/^下振れ/),
    next:signal+watch
  };
}
export function AccelerationCard({ card, open }: { card: AnalysisSummary; open: () => void }) {
  return <article style={{margin:8, border:"1px solid var(--border,#cbd5e1)", borderRadius:8}}>
    <button type="button" onClick={open} style={{display:"block",padding:12,textAlign:"left",width:"100%",background:"transparent",color:"inherit",border:0,cursor:"pointer",font:"inherit",lineHeight:1.65,overflowWrap:"anywhere"}}>
      <strong>{card.company_name}（{card.ticker}）</strong>
      <div style={{fontSize:12,color:"var(--text-muted,#475569)",marginBottom:6}}>{periodLabel(card)} · {tag(card)}</div>
      <span style={{fontSize:14}}>{lead(card)}</span>
    </button>
  </article>;
}
type PDFStatus = "idle" | "checking" | "available" | "unavailable";
const pdfChecks = new Map<string, {at: number; request: Promise<boolean>}>();
function checkPDF(sha: string): Promise<boolean> {
  const cached=pdfChecks.get(sha);
  if(cached && Date.now()-cached.at<15000) return cached.request;
  const request=fetch(`/api/opacc-pdf?sha=${encodeURIComponent(sha)}`,{cache:"no-store",signal:AbortSignal.timeout(9000)})
    .then(async r=>r.ok && (await r.json()).available===true).catch(()=>false);
  pdfChecks.set(sha,{at:Date.now(),request});return request;
}
export function CitationPDF({source,page,quote}: {source: AnalysisDetail["source_index"][number] | undefined;page:number;quote:string}) {
  const [status,setStatus]=useState<PDFStatus>("idle");
  const current=useRef(0);
  const direct=source ? filingLink(source,page) : undefined;
  const url=source ? verifiedPDFLink(source,page) : undefined;
  useEffect(()=>()=>{current.current++;},[]);
  const check=async()=>{
    const id=++current.current;
    if(!source || !url){setStatus("unavailable");return;}
    setStatus("checking");const available=await checkPDF(source.sha256);
    if(id===current.current)setStatus(available?"available":"unavailable");
  };
  return <details onToggle={e=>{if(e.currentTarget.open && !direct)void check();}}>
    <summary style={{cursor:"pointer",margin:"8px 0 0 12px"}}>{readingText(quote) || "引用原文を確認"}</summary>
    {direct ? <><a href={direct} target="_blank" rel="noopener noreferrer">原本PDFを開く</a><small>（分析用の原本と照合済み）</small></> : status==="available" && url ? <><a href={url} target="_blank" rel="noopener noreferrer">原本PDFを開く</a><small>（IR BANK掲載・保存原本と同一PDF）</small></>
      : status==="unavailable" ? <p role="status">この引用のPDFは現在利用不可です。<button onClick={()=>void check()}>再確認</button></p>
      : <p role="status">原本PDFを確認中...</p>}

  </details>;
}
const smallButton: React.CSSProperties={border:"1px solid var(--border,#cbd5e1)",padding:"6px 12px",borderRadius:7,background:"transparent",color:"inherit",font:"inherit",fontSize:13,cursor:"pointer"};
export function AccelerationDetail({ detail, onOpenPL }: { detail: AnalysisDetail; onOpenPL?: (ticker: string) => void }) {
  const brief=detail.analysis.brief ?? earlierBrief(detail);
  const rows=[
    ["利益が改善した理由",brief.driver],
    ["この勢いは続くか",brief.outlook],
    ["通期計画の見方",brief.plan],
    ["次の決算で見る点",brief.next]
  ].filter(([,line])=>line);
  const documents=detail.source_index.map(source=>({source,refs:detail.analysis.evidence.filter(e=>e.source_id===source.id)})).filter(d=>d.refs.length);
  const scope=detail.limitations.find(line=>line.startsWith("当期と前年を継続事業ベース"))?.split("。").slice(0,2).join("。");
  return <article style={{padding:"0 clamp(16px,4vw,32px) 26px",fontSize:15,lineHeight:1.85,overflowWrap:"anywhere",textAlign:"left"}}>
    <header style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",justifyContent:"space-between",marginBottom:18}}>
      <div>
        <h3 style={{fontSize:17,margin:0}}>{detail.company_name}（{detail.ticker}）</h3>
        <div style={{fontSize:13,color:"var(--text-muted,#475569)"}}>{periodLabel(detail)} · {tag(detail)}</div>
      </div>
      {onOpenPL && <button type="button" style={smallButton} onClick={() => onOpenPL(detail.ticker)}>この企業のPLを表示</button>}
    </header>
    <p style={{margin:0,padding:"12px 16px",borderLeft:"4px solid var(--primary,#2563eb)",borderRadius:6,background:"var(--primary-light,#eff6ff)",fontWeight:700,fontSize:17,lineHeight:1.7}}>{lead(detail)}</p>
    {rows.map(([title,line])=><section key={title} style={{marginTop:20}}>
      <h4 style={{fontSize:15,margin:"0 0 4px",fontWeight:700}}>{title}</h4>
      <p style={{margin:0}}>{readingText(line)}</p>
    </section>)}
    {documents.length>0 && <details style={{borderTop:"1px solid var(--border,#cbd5e1)",paddingTop:12,marginTop:24,fontSize:13}}>
      <summary style={{cursor:"pointer"}}>決算資料・引用原文</summary>
      {detail.period.quarter===4 && <p>第4四半期は通期から第3四半期累計を引いた単独の実績です。</p>}
      {scope && <p>{readingText(scope)}。</p>}
      {documents.map(({source,refs})=><details key={source.id} style={{marginTop:10}}>
        <summary style={{cursor:"pointer"}}>{readingText(source.title) || "決算資料"}</summary>
        {refs.map((e,i)=><CitationPDF key={i} source={source} page={e.page} quote={e.quote}/>)}
      </details>)}
    </details>}
  </article>;
}
function Feed({onOpenPL}: {onOpenPL?: (ticker: string) => void}) {
  const enabled=process.env.NEXT_PUBLIC_OPACC_V2_DISPLAY_ENABLED === "1";
  const [cards,setCards]=useState<AnalysisSummary[]>([]);
  const [expanded,setExpanded]=useState(false);
  const panelId=useId();
  const [notices,setNotices]=useState<DisclosureNotice[]>([]);
  const [now,setNow]=useState(()=>Date.now());
  const [detail,setDetail]=useState<AnalysisDetail|null>(null);
  const requestId=useRef(0);
  const [error,setError]=useState("");const [loading,setLoading]=useState(false);
  useEffect(()=>{
    if (!enabled) return;
    let alive=true;let inFlight=false;
    const load=async()=>{
      if(inFlight)return;
      inFlight=true;const checkedAt=Date.now();setNow(checkedAt);
      try {
        const client=createSupabaseBrowser();const summaries:unknown[]=[];
        for(let offset=0;;offset+=100){
          const {data,error}=await client.from("opacc_v2_cards").select("summary").order("completed_at",{ascending:false}).order("card_id").range(offset,offset+99);
          if(error)throw error;
          summaries.push(...(data??[]).map(x=>x.summary));
          if((data??[]).length<100)break;
        }
        const published=uniqueCards(summaries);
        if(!alive)return;
        setCards(published);setError("");
        // Independent of the normal notification pane's date, search and category filters.
        const tickers=[...new Set(published.filter(c=>/^\d{14}$/.test(c.disclosure_id??"")).map(c=>c.ticker))];
        const day=jstDayWindow(checkedAt);const today:DisclosureNotice[]=[];
        try {
          for(let i=0;i<tickers.length;i+=50){
            for(let offset=0;;offset+=100){
              const {data,error}=await client.from("tdnet_events").select("ticker,disclosed_at,pdf_url,source_url")
                .in("ticker",tickers.slice(i,i+50)).gte("disclosed_at",new Date(day.start).toISOString()).lt("disclosed_at",new Date(day.end).toISOString())
                .order("disclosed_at",{ascending:false}).order("id").range(offset,offset+99);
              if(error)throw error;
              today.push(...(data??[]));if((data??[]).length<100)break;
            }
          }
          if(alive)setNotices(today);
        } catch {if(alive)setNotices([]);} // Unknown disclosure dates must not create a new badge.
      } catch { if (alive) {setNotices([]);setError("利益加速の分析情報を取得できません。通常の決算通知は利用できます。");} }
      finally {inFlight=false;}
    };
    const refresh=()=>{if(document.visibilityState==="visible")void load();};
    let dayTimer:ReturnType<typeof setTimeout>;
    const tickDay=()=>{const time=Date.now();setNow(time);dayTimer=setTimeout(tickDay,jstDayWindow(time).end-time+10);};
    tickDay();document.addEventListener("visibilitychange",refresh);
    void load();const timer=setInterval(()=>void load(),60000);
    return ()=>{alive=false;requestId.current++;clearInterval(timer);clearTimeout(dayTimer);document.removeEventListener("visibilitychange",refresh);};
  },[enabled]);
  if (!enabled) return null;
  const open=async(card: AnalysisSummary)=>{
    const current=++requestId.current;
    setLoading(true);setDetail(null);
    try {
      const {data,error}=await createSupabaseBrowser().from("opacc_v2_cards").select("payload").eq("card_id",card.card_id).eq("revision",card.revision).single();
      if (current!==requestId.current) return;
      if (error || !validDetail(data?.payload,card)) throw new Error("detail unavailable");
      setDetail(data.payload);setError("");
    } catch { if (current===requestId.current) setError("考察の取得・検証に失敗しました。カードの更新後に再度お試しください。"); }
    finally {if (current===requestId.current) setLoading(false);}
  };
  const newCount=countTodayPublished(cards,notices,now);
  const label=`営業利益YoY加速分析（${cards.length}件）${newCount>0 ? ` 新着あり ${newCount}件` : ""}`;
  return <section aria-label="営業利益YoY加速の分析" style={{minWidth:0,flexShrink:0}}>
    <button type="button" aria-expanded={expanded} aria-controls={panelId} aria-label={label} title={label}
      onClick={()=>{setExpanded(v=>!v);if(expanded){requestId.current++;setDetail(null);setLoading(false);}}}
      style={{display:"flex",alignItems:"center",gap:5,width:"100%",minWidth:0,boxSizing:"border-box",padding:"8px 10px",border:0,borderBottom:"1px solid var(--border,#8196ac)",background:"var(--card-bg,transparent)",color:"inherit",fontSize:12,lineHeight:"18px",textAlign:"left",cursor:"pointer"}}>
      <span aria-hidden="true" style={{flexShrink:0}}>{expanded ? "▼" : "▶"}</span>
      <span style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>営業利益YoY加速分析</span>
      <span style={{flexShrink:0,whiteSpace:"nowrap"}}>（{cards.length}件）</span>
      {newCount>0 && <span style={{marginLeft:"auto",flexShrink:0,whiteSpace:"nowrap",fontSize:11,color:"var(--warning,#b45309)"}}>● 新着あり {newCount}件</span>}
    </button>
    <div id={panelId} hidden={!expanded} style={{maxHeight:"min(42vh,420px)",overflowY:"auto",overscrollBehavior:"contain"}}>
    {error && <p role="status">{error}</p>}{loading && <p role="status">考察を読み込み中...</p>}
    {cards.map(card=><AccelerationCard key={card.card_id} card={card} open={()=>void open(card)} />)}
    </div>
    {detail && <dialog open aria-label="営業利益加速の分析" style={{position:"fixed",inset:0,margin:"auto",zIndex:1100,width:"min(740px,94vw)",maxHeight:"90dvh",boxSizing:"border-box",border:"1px solid var(--border,#cbd5e1)",borderRadius:14,boxShadow:"0 14px 60px #0003",padding:0,overflowY:"auto",overscrollBehavior:"contain",background:"var(--card-bg,white)",color:"var(--text,#172a3c)"}}>
      <div style={{display:"flex",justifyContent:"flex-end",padding:"10px 16px",position:"sticky",top:0,background:"inherit"}}>
        <button type="button" style={smallButton} onClick={()=>{requestId.current++;setDetail(null);}}>閉じる</button>
      </div>
      <AccelerationDetail detail={detail} onOpenPL={onOpenPL ? ticker=>{requestId.current++;setDetail(null);onOpenPL(ticker);} : undefined}/>
    </dialog>}
  </section>;
}
class FeedBoundary extends React.Component<{children: React.ReactNode},{failed:boolean}> {
  state={failed:false};static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed ? <p role="status">利益加速分析の表示を保留しています。</p> : this.props.children;}
}
export default function AccelerationFeed({onOpenPL}: {onOpenPL?: (ticker: string) => void}){return <FeedBoundary><Feed onOpenPL={onOpenPL}/></FeedBoundary>;}
