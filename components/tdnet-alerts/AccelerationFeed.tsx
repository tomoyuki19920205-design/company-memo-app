"use client";
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createSupabaseBrowser } from "@/lib/supabase-browser";
import { filingLink, cardsForDisclosureDay, countTodayPublished, jstDayWindow, uniqueCards, validDetail, type AnalysisSummary, type AnalysisDetail, type DisclosureNotice } from "@/lib/opacc-v2";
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
type OpenReport = { key: string } & (
  | { status: "loading" | "error" }
  | { status: "ready"; detail: AnalysisDetail }
);
const reportKey = (card: AnalysisSummary) => card.card_id + ":" + card.revision;

function AccelerationCard({ card, report, toggle, onOpenPL }: {
  card: AnalysisSummary;
  report: OpenReport | null;
  toggle: () => void;
  onOpenPL?: (ticker: string) => void;
}) {
  const bodyId=useId();
  const item=useRef<HTMLElement>(null);
  const expanded=report!==null;
  useLayoutEffect(()=>{
    // Move only the report list. scrollIntoView would also move the TDnet pane.
    const node=item.current;
    const list=node?.parentElement;
    if (!node || !list || !expanded) return;
    const reveal=()=>{
      list.scrollTop+=node.getBoundingClientRect().top-list.getBoundingClientRect().top-5;
    };
    if (list.clientHeight) {reveal();return;}
    // The mobile PL pane hides the list. Reveal the report when the list returns.
    const observer=new ResizeObserver(()=>{
      if (!list.clientHeight) return;
      observer.disconnect();
      reveal();
    });
    observer.observe(list);
    return ()=>observer.disconnect();
  },[expanded,report?.status]);
  return <article ref={item} style={{margin:6,border:"1px solid",borderColor:expanded?"var(--primary,#2563eb)":"var(--border,#cbd5e1)",borderRadius:8}}>
    <button type="button" aria-expanded={expanded} aria-controls={bodyId}
      onClick={event=>{
        const node=item.current;
        const list=node?.parentElement;
        if (expanded && node && list) {
          list.scrollTop+=Math.min(0,node.getBoundingClientRect().top-list.getBoundingClientRect().top-5);
        }
        event.currentTarget.focus({preventScroll:true});
        toggle();
      }}
      style={{position:expanded?"sticky":"relative",top:0,zIndex:1,display:"block",padding:"9px 11px",textAlign:"left",width:"100%",background:"var(--card-bg,white)",color:"inherit",border:0,borderRadius:7,cursor:"pointer",font:"inherit",lineHeight:1.55,overflowWrap:"anywhere"}}>
      <span style={{display:"flex",alignItems:"center",gap:6}}>
        <strong style={{flex:1,minWidth:0,fontSize:14}}>{card.company_name}（{card.ticker}）</strong>
        <span style={{flexShrink:0,fontSize:12}}><span aria-hidden="true">{expanded?"▲":"▼"}</span> {expanded?"閉じる":"開く"}</span>
      </span>
      <span style={{display:"block",fontSize:12,color:"var(--text-muted,#475569)"}}>{periodLabel(card)} · {tag(card)}</span>
      {!expanded && <span style={{display:"block",fontSize:14,marginTop:6}}>{lead(card)}</span>}
    </button>
    <div id={bodyId} hidden={!expanded} aria-busy={report?.status==="loading"}>
      {report?.status==="loading" && <p role="status" style={{padding:12}}>考察を読み込み中...</p>}
      {report?.status==="error" && <p role="status" style={{padding:12}}>考察を取得できませんでした。カードを閉じてもう一度開いてください。</p>}
      {report?.status==="ready" && <AccelerationDetail detail={report.detail} onOpenPL={onOpenPL} />}
    </div>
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
  return <div style={{padding:"0 11px 14px",fontSize:14,lineHeight:1.8,overflowWrap:"anywhere",textAlign:"left"}}>
    <p style={{margin:0,padding:"9px 10px",borderLeft:"3px solid var(--primary,#2563eb)",borderRadius:6,background:"var(--primary-light,#eff6ff)",fontWeight:700,fontSize:15,lineHeight:1.7}}>{lead(detail)}</p>
    {onOpenPL && <button type="button" style={{...smallButton,marginTop:10}} onClick={() => onOpenPL(detail.ticker)}>この企業のPLを表示</button>}
    {rows.map(([title,line])=><section key={title} style={{marginTop:14}}>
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
  </div>;
}
type FeedProps = { selectedDate: string | null; onOpenPL?: (ticker: string) => void };
function Feed({selectedDate,onOpenPL}: FeedProps) {
  const enabled=process.env.NEXT_PUBLIC_OPACC_V2_DISPLAY_ENABLED === "1";
  const [published,setPublished]=useState<AnalysisSummary[]>([]);
  const [expanded,setExpanded]=useState(false);
  const panelId=useId();
  const [notices,setNotices]=useState<DisclosureNotice[]>([]);
  const [now,setNow]=useState(()=>Date.now());
  const [report,setReport]=useState<OpenReport|null>(null);
  const [error,setError]=useState("");
  const [lookupError,setLookupError]=useState(false);
  const [resolvedDate,setResolvedDate]=useState<string | null>(null);
  useEffect(()=>{
    if (!enabled) return;
    setReport(null);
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
        const tickers=[...new Set(published.filter(c=>!c.pilot?.disclosed_at && /^\d{14}$/.test(c.disclosure_id??"")).map(c=>c.ticker))];
        const day=jstDayWindow(selectedDate ? Date.parse(selectedDate+"T00:00:00+09:00") : checkedAt);
        const matched:DisclosureNotice[]=[];
        let failed=false;
        try {
          for(let i=0;i<tickers.length;i+=50){
            for(let offset=0;;offset+=100){
              const {data,error}=await client.from("tdnet_events").select("ticker,disclosed_at,pdf_url,source_url")
                .in("ticker",tickers.slice(i,i+50)).gte("disclosed_at",new Date(day.start).toISOString()).lt("disclosed_at",new Date(day.end).toISOString())
                .order("disclosed_at",{ascending:false}).order("id").range(offset,offset+99);
              if(error)throw error;
              if (!alive) return;
              matched.push(...(data??[]));if((data??[]).length<100)break;
            }
          }
        } catch {failed=true;}
        if (!alive) return;
        const known=failed ? [] : matched;
        const visible=selectedDate ? cardsForDisclosureDay(published,known,selectedDate,checkedAt) : published;
        setPublished(published);setNotices(known);setError("");
        setLookupError(failed);setResolvedDate(selectedDate);
        setReport(current=>current && visible.some(c=>reportKey(c)===current.key) ? current : null);
      } catch { if (alive) {setNotices([]);setError("利益加速の分析情報を取得できません。通常の決算通知は利用できます。");} }
      finally {inFlight=false;}
    };
    const refresh=()=>{if(document.visibilityState==="visible")void load();};
    let dayTimer:ReturnType<typeof setTimeout>;
    const tickDay=()=>{const time=Date.now();setNow(time);dayTimer=setTimeout(tickDay,jstDayWindow(time).end-time+10);};
    tickDay();document.addEventListener("visibilitychange",refresh);
    void load();const timer=setInterval(()=>void load(),60000);
    return ()=>{alive=false;clearInterval(timer);clearTimeout(dayTimer);document.removeEventListener("visibilitychange",refresh);};
  },[enabled,selectedDate]);
  if (!enabled) return null;
  const cards=selectedDate ? cardsForDisclosureDay(published,notices,selectedDate,now) : published;
  const toggleReport=async(card: AnalysisSummary)=>{
    const key=reportKey(card);
    if (report?.key===key) {setReport(null);return;}
    // A second click, another selection or a new revision invalidates this request.
    const pending: OpenReport={key,status:"loading"};
    setReport(pending);
    // Follow the user's click, never a late detail response or background refresh.
    onOpenPL?.(card.ticker);
    try {
      const {data,error}=await createSupabaseBrowser().from("opacc_v2_cards").select("payload").eq("card_id",card.card_id).eq("revision",card.revision).single();
      const detail:unknown=data?.payload;
      if (error || !validDetail(detail,card)) throw new Error("detail unavailable");
      setReport(current=>current===pending ? {key,status:"ready",detail} : current);
    } catch {
      setReport(current=>current===pending ? {key,status:"error"} : current);
    }
  };
  const newCount=selectedDate && selectedDate!==jstDayWindow(now).key ? 0 : countTodayPublished(cards,notices,now);
  const label=`営業利益YoY加速分析（${cards.length}件）${newCount>0 ? ` 新着あり ${newCount}件` : ""}`;
  return <section aria-label="営業利益YoY加速の分析" style={{minWidth:0,flexShrink:0}}>
    <button type="button" aria-expanded={expanded} aria-controls={panelId} aria-label={label} title={label}
      onClick={()=>{setExpanded(v=>!v);setReport(null);}}
      style={{display:"flex",alignItems:"center",gap:5,width:"100%",minWidth:0,boxSizing:"border-box",padding:"8px 10px",border:0,borderBottom:"1px solid var(--border,#8196ac)",background:"var(--card-bg,transparent)",color:"inherit",fontSize:12,lineHeight:"18px",textAlign:"left",cursor:"pointer"}}>
      <span aria-hidden="true" style={{flexShrink:0}}>{expanded ? "▼" : "▶"}</span>
      <span style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>営業利益YoY加速分析</span>
      <span style={{flexShrink:0,whiteSpace:"nowrap"}}>（{cards.length}件）</span>
      {newCount>0 && <span style={{marginLeft:"auto",flexShrink:0,whiteSpace:"nowrap",fontSize:11,color:"var(--warning,#b45309)"}}>● 新着あり {newCount}件</span>}
    </button>
    <div id={panelId} className="acceleration-report-list" hidden={!expanded} style={{maxHeight:"min(42vh,420px)",overflowY:"auto",overflowAnchor:"none",overscrollBehavior:"contain",scrollPaddingTop:66}}>
      {error && <p role="status">{error}</p>}
      {!error && selectedDate && lookupError && <p role="status" style={{padding:10}}>一部のレポートの開示日を確認できませんでした。</p>}
      {!error && !lookupError && cards.length===0 && <p role="status" style={{padding:10}}>
        {resolvedDate!==selectedDate ? "読み込み中..." : selectedDate ? "選択した日に開示された決算のレポートはありません。" : "レポートはありません。"}
      </p>}
      {cards.map(card=><AccelerationCard key={reportKey(card)} card={card}
        report={report?.key===reportKey(card) ? report : null}
        toggle={()=>void toggleReport(card)} onOpenPL={onOpenPL}/>)}
    </div>
  </section>;
}
class FeedBoundary extends React.Component<{children: React.ReactNode},{failed:boolean}> {
  state={failed:false};static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed ? <p role="status">利益加速分析の表示を保留しています。</p> : this.props.children;}
}
export default function AccelerationFeed(props: FeedProps){return <FeedBoundary><Feed {...props}/></FeedBoundary>;}
