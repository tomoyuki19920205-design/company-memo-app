"use client";
import { InvestorCard, useInvestors } from "./EdinetFeed";
import { mergeNews } from "@/lib/edinet/feed";

import Link from "next/link";
import { publicationLabel, isDateOnlyNews } from "@/lib/news-publication";
const isContentPolicy = (row: { tags: string[] }) => row.tags.includes("CN-CONTENT-FIRST-v1");
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SectorReportMarkdown from "@/components/SectorReportMarkdown";
import { loadCompanyMaster, loadNewsStream } from "@/lib/viewer-api";
import { isNYMarketReport, isSafeSourceUrl, isSectorReport } from "@/lib/news-filter";
import { formatNyIndexPercent, normalizeNyIndexMarkdown } from "@/lib/ny-index-display";
import { DEFAULT_NEWS_SPLIT_RATIO, NEWS_SPLIT_STORAGE_KEY, clampNewsSplitRatio, getNewsSplitBounds, newsSplitRatioFromPointer, parseStoredNewsSplitRatio, resizeNewsSplitWithKeyboard } from "@/lib/news-pane-layout";
import type { EarningsRelevance, NewsDirection, NewsQuery, NewsStreamItem } from "@/types/news";
import WeeklyPdfCard from "@/components/WeeklyPdfCard";
import MorningPdfCard from "@/components/MorningPdfCard";
import TopNavigation from "@/components/TopNavigation";

const LAST_SEEN_KEY = "last_seen_news_timestamp";
const dateTime = (value: string) => new Intl.DateTimeFormat("ja-JP", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tokyo" }).format(new Date(value));
const sourceDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.replaceAll("-", "/") : dateTime(value);
const periods = { today: 1, "3d": 3, "7d": 7, "30d": 30, all: 0 } as const;

export default function NewsMonitor() {
    const params = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
    const [search, setSearch] = useState(params?.get("ticker") ?? "");
    const [period, setPeriod] = useState<keyof typeof periods>("7d");
    const [reportType, setReportType] = useState<"company_news" | "sector_weekly" | "ny_market_daily" | "investor" | "">("");
    const [direction, setDirection] = useState<NewsDirection | "">("");
    const [importance, setImportance] = useState<NewsQuery["importance"] | "">("");
    const [category, setCategory] = useState("");
    const [relevance, setRelevance] = useState<EarningsRelevance | "">("");
    const [sort, setSort] = useState<"newest" | "importance" | "published">("newest");
    const [rows, setRows] = useState<NewsStreamItem[]>([]);
    const [names, setNames] = useState(new Map<string, string>());
    const [selected, setSelected] = useState<NewsStreamItem | null>(null);
    const listScrollRef = useRef(0);
    const detailRef = useRef<HTMLElement>(null);
    const openNews = (row: NewsStreamItem) => {
        listScrollRef.current = window.scrollY;
        setSelected(row);
        if (window.matchMedia("(max-width: 900px)").matches) {
            requestAnimationFrame(() => {
                window.scrollTo(0, 0);
                detailRef.current?.focus({ preventScroll: true });
            });
        }
    };
    const returnToNews = () => {
        setSelected(null);
        if (window.matchMedia("(max-width: 900px)").matches) {
            requestAnimationFrame(() => window.scrollTo(0, listScrollRef.current));
        }
    };
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [offset, setOffset] = useState(0);
    const [lastSeen, setLastSeen] = useState("");
    const [splitRatio, setSplitRatio] = useState(DEFAULT_NEWS_SPLIT_RATIO);
    const [layoutWidth, setLayoutWidth] = useState(0);
    const [isResizing, setIsResizing] = useState(false);
    const layoutRef = useRef<HTMLDivElement>(null);
    const splitterRef = useRef<HTMLDivElement>(null);
    const activePointerRef = useRef<number | null>(null);
    const splitRatioRef = useRef(DEFAULT_NEWS_SPLIT_RATIO);

    const since = useMemo(() => periods[period] ? new Date(Date.now() - periods[period] * 86400000).toISOString() : undefined, [period]);
    const investors = useInvestors(reportType==="investor"||!reportType&&!direction&&!importance&&!category&&!relevance,search,reportType==="investor"?"investor":"all",since);
    const request = useRef(0);
    const [more,setMore] = useState(false);
    const merged = useMemo(()=>mergeNews(rows,investors.items,sort,more),[rows,investors.items,sort,more]);
    const fetchRows = useCallback(async (append = false) => {
        const seq=++request.current;
        setLoading(true); setError("");
        if(!append){setMore(false);setRows([]);}
        if(reportType==="investor"){setLoading(false);return;}
        const nextOffset = append ? offset + 50 : 0;
        try {
            const data = await loadNewsStream({ search: search || undefined, since, reportType: reportType || undefined, direction: direction || undefined, importance: importance || undefined, category: category || undefined, earningsRelevance: relevance || undefined, sort, limit: 50, offset: nextOffset });
            if(seq!==request.current)return;
            setMore(data.length===50);
            setRows((current) => append ? [...current, ...data] : data);
            setOffset(nextOffset);
        } catch (err) { if(seq===request.current)setError(err instanceof Error ? err.message : "ニュース取得に失敗しました"); }
        finally { if(seq===request.current)setLoading(false); }
    }, [search, since, reportType, direction, importance, category, relevance, sort, offset]);

    useEffect(() => { const timer = setTimeout(() => { void fetchRows(false); }, 200); return () => clearTimeout(timer); }, [search, since, reportType, direction, importance, category, relevance, sort]);
    useEffect(() => { loadCompanyMaster().then((items) => setNames(new Map(items.map((item) => [item.ticker, item.company_name])))); const previous = localStorage.getItem(LAST_SEEN_KEY) ?? ""; setLastSeen(previous); localStorage.setItem(LAST_SEEN_KEY, new Date().toISOString()); }, []);
    useEffect(() => {
        let restoredRatio = DEFAULT_NEWS_SPLIT_RATIO;
        try { restoredRatio = parseStoredNewsSplitRatio(window.localStorage.getItem(NEWS_SPLIT_STORAGE_KEY)); } catch { /* storage can be unavailable */ }
        splitRatioRef.current = restoredRatio;
        setSplitRatio(restoredRatio);

        const layout = layoutRef.current;
        if (!layout) return;
        const measure = () => setLayoutWidth(layout.getBoundingClientRect().width);
        measure();
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
        observer?.observe(layout);
        if (!observer) window.addEventListener("resize", measure);
        return () => {
            observer?.disconnect();
            if (!observer) window.removeEventListener("resize", measure);
            const splitter = splitterRef.current;
            const pointerId = activePointerRef.current;
            if (splitter && pointerId !== null && splitter.hasPointerCapture(pointerId)) splitter.releasePointerCapture(pointerId);
        };
    }, []);

    const effectiveSplitRatio = layoutWidth > 0 ? clampNewsSplitRatio(splitRatio, layoutWidth) : splitRatio;
    const splitBounds = getNewsSplitBounds(layoutWidth);
    const layoutStyle = layoutWidth > 0 ? { "--news-left-width": `${effectiveSplitRatio * splitBounds.availableWidth}px` } as React.CSSProperties : undefined;
    const saveSplitRatio = useCallback((ratio: number) => {
        splitRatioRef.current = ratio;
        setSplitRatio(ratio);
        try { window.localStorage.setItem(NEWS_SPLIT_STORAGE_KEY, String(ratio)); } catch { /* storage can be unavailable */ }
    }, []);
    const updateSplitRatio = (ratio: number) => { splitRatioRef.current = ratio; setSplitRatio(ratio); };
    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        activePointerRef.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        setIsResizing(true);
    };
    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerRef.current !== event.pointerId) return;
        const layout = layoutRef.current;
        if (!layout) return;
        event.preventDefault();
        const rect = layout.getBoundingClientRect();
        updateSplitRatio(newsSplitRatioFromPointer(event.clientX, rect.left, rect.width));
    };
    const finishPointerResize = (event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerRef.current !== event.pointerId) return;
        activePointerRef.current = null;
        setIsResizing(false);
        saveSplitRatio(splitRatioRef.current);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };
    const handleSplitterKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        saveSplitRatio(resizeNewsSplitWithKeyboard(effectiveSplitRatio, event.key, event.shiftKey, layoutWidth));
    };
    const resetSplitRatio = () => saveSplitRatio(DEFAULT_NEWS_SPLIT_RATIO);

    return <main className={`news-monitor${selected ? " mobile-news-detail" : ""}`}>
        <header className="news-monitor-header"><div><TopNavigation active="news" /><h1>News Monitor</h1><p>企業ニュース、東証33業種週次、NY市場モーニングレポートを新着順で確認</p></div></header>
        <div className="news-filters">
            <label>期間<select value={period} onChange={(e) => setPeriod(e.target.value as keyof typeof periods)}><option value="today">今日</option><option value="3d">3日</option><option value="7d">7日</option><option value="30d">30日</option><option value="all">全期間</option></select></label>
            <label>銘柄 / 企業 / 投資家 / 業種 / レポート<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="7203 / 会社名 / 鉄鋼 / NY市場" /></label>
            <label>種別<select value={reportType} onChange={(e) => setReportType(e.target.value as typeof reportType)}><option value="">すべて</option><option value="investor">投資家</option><option value="company_news">会社ニュース</option><option value="sector_weekly">業種レポート</option><option value="ny_market_daily">NY市場レポート</option></select></label>
            <label>方向<select value={direction} onChange={(e) => setDirection(e.target.value as NewsDirection | "")}><option value="">すべて</option>{["positive","negative","mixed","neutral"].map((v) => <option key={v}>{v}</option>)}</select></label>
            <label>重要度<select value={importance} onChange={(e) => setImportance(e.target.value as NewsQuery["importance"] | "")}><option value="">すべて</option>{["A+","A","B","C","high","medium","low"].map((v) => <option key={v}>{v}</option>)}</select></label>
            <label>会社カテゴリ<input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="orders" disabled={reportType !== "" && reportType !== "company_news"} /></label>
            <label>決算関連<select value={relevance} onChange={(e) => setRelevance(e.target.value as EarningsRelevance | "")} disabled={reportType !== "" && reportType !== "company_news"}><option value="">すべて</option>{["direct","likely","general","context","unknown"].map((v) => <option key={v}>{v}</option>)}</select></label>
            <label>並び順<select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="newest">Newest</option><option value="importance">Importance</option><option value="published">Published date</option></select></label>
        </div>
        {reportType==="investor" && investors.filters}
        {investors.error && <div className="error-bar">{investors.error} <button onClick={investors.retry}>再取得</button></div>}
        {error && <div className="error-bar">{error}</div>}
        <div ref={layoutRef} className={`news-monitor-layout${isResizing ? " is-resizing" : ""}`} style={layoutStyle}><section id="news-feed" className="news-feed" aria-live="polite">
            {(!reportType || reportType === "ny_market_daily") && !search.trim() && !direction && !importance && !category && !relevance && <MorningPdfCard lastSeen={lastSeen} />}
            {(!reportType || reportType === "sector_weekly") && !search.trim() && !direction && !importance && !category && !relevance && <WeeklyPdfCard lastSeen={lastSeen} />}
            {!loading && merged.length === 0 && <p className="news-empty">条件に一致するニュースはありません</p>}
            {merged.map((row) => {
                if("payload" in row)return <InvestorCard key={row.id} item={row} flag={investors.flag} isNew={!!lastSeen && Date.parse(row.detected)>Date.parse(lastSeen)}/>;
                const sector = isSectorReport(row);
                const nyMarket = isNYMarketReport(row);
                const cardClass = sector ? "sector-report-card" : nyMarket ? "ny-market-report-card" : `temporal-${row.temporal_status}`;
                return <article className={`news-card ${cardClass}`} key={row.stream_id} onClick={() => openNews(row)} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openNews(row); } }} role="button" tabIndex={0}>
                    <div className="news-card-meta"><time>{!sector && !nyMarket ? publicationLabel(row) : dateTime(row.sort_at)}</time>{sector ? <span>東証33業種</span> : nyMarket ? <span>NY市場</span> : <Link href={`/?ticker=${encodeURIComponent(row.ticker)}`} onClick={(e) => e.stopPropagation()}>{row.ticker} {names.get(row.ticker) ?? row.company_name ?? ""}</Link>}{lastSeen && row.created_at > lastSeen && <b className="new-badge">NEW</b>}</div>
                    <h2>{row.title}</h2><div className="news-badges">{isContentPolicy(row) ? <><span>事業ニュース</span><span>内容方針による利用候補／TDnet未照合</span></> : <><span>{row.category}</span><span className={`news-badge direction-${row.direction}`}>{row.direction}</span><span className={`news-badge importance-${row.importance.replace("+", "-plus")}`}>{row.importance}</span>{!sector && !nyMarket && <span>{row.earnings_relevance}</span>}</>}</div>
                    {nyMarket ? <NYMarketCardSummary row={row} /> : sector ? <ul className="sector-summary-bullets">{row.summary_bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}</ul> : <p>{row.summary}</p>}
                    <small>{nyMarket ? "NY市場モーニングレポート" : sector ? "東証33業種週次レポート" : row.source_name}</small>
                </article>;
            })}
            {loading && <p className="news-empty">読み込み中...</p>}
            {!loading && more && <button className="btn btn-load" onClick={() => void fetchRows(true)}>さらに読み込む</button>}
        </section>
        <div ref={splitterRef} className={`news-pane-splitter${isResizing ? " is-resizing" : ""}`} role="separator" aria-label="ニュース一覧と詳細の幅を変更" aria-orientation="vertical" aria-controls="news-feed news-detail" aria-valuemin={Math.round(splitBounds.minRatio * 100)} aria-valuemax={Math.round(splitBounds.maxRatio * 100)} aria-valuenow={Math.round(effectiveSplitRatio * 100)} tabIndex={0} data-testid="news-pane-splitter" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={finishPointerResize} onPointerCancel={finishPointerResize} onKeyDown={handleSplitterKeyDown} onDoubleClick={resetSplitRatio} />
        <aside ref={detailRef} tabIndex={-1} id="news-detail" className="news-detail">{selected ? <><button className="mobile-pane-button" onClick={returnToNews}>← ニュース一覧</button><button className="news-detail-close" aria-label="ニュース詳細を閉じる" onClick={returnToNews}>×</button>{isNYMarketReport(selected) ? <NYMarketDetail row={selected} /> : isSectorReport(selected) ? <SectorDetail row={selected} /> : <CompanyDetail row={selected} names={names} />}</> : <p className="news-empty">ニュースを選択すると詳細を表示します</p>}</aside></div>
    </main>;
}

function CompanyDetail({ row, names }: { row: Extract<NewsStreamItem, { report_type: "company_news" }>; names: Map<string, string> }) {
    return <><h2>{row.title}</h2><p><Link href={`/?ticker=${row.ticker}`}>{row.ticker} {names.get(row.ticker) ?? row.company_name}</Link></p><dl><dt>公表</dt><dd>{publicationLabel(row)}</dd><dt>確認</dt><dd>{dateTime(row.checked_at)}</dd><dt>Source</dt><dd>{row.source_name}</dd><dt>分類</dt><dd>{isContentPolicy(row) ? "内容方針による利用候補／TDnet未照合（投資上の重要度は未付与）" : `${row.category} / ${row.direction} / ${row.importance}`}</dd><dt>決算関連</dt><dd>{row.earnings_relevance}</dd><dt>Temporal</dt><dd>{row.temporal_status}{row.valid_until ? ` (until ${dateTime(row.valid_until)})` : ""}</dd></dl><h3>Summary</h3><p>{row.summary}</p><h3>{isContentPolicy(row) ? "本文に基づく候補理由" : "Why it matters"}</h3><p>{row.why_it_matters}</p>{row.evidence_excerpt && <><h3>Evidence excerpt</h3><blockquote>{row.evidence_excerpt}</blockquote></>}<div className="news-tags">{row.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>{row.source_url && isSafeSourceUrl(row.source_url) && <a className="btn btn-load" href={row.source_url} target="_blank" rel="noopener noreferrer">原文を開く</a>}</>;
}

function indexMove(row: Extract<NewsStreamItem, { report_type: "ny_market_daily" }>, aliases: string[]): string | null {
    const normalized = new Map(Object.entries(row.index_moves).map(([key, value]) => [key.toLocaleLowerCase().replace(/[^a-z0-9]/g, ""), value]));
    const value = aliases.map((alias) => normalized.get(alias)).find((item) => item !== undefined);
    const change = typeof value === "number" ? value : value && typeof value === "object" && "change_pct" in value ? (value as { change_pct?: unknown }).change_pct : null;
    return typeof change === "number" && Number.isFinite(change) ? formatNyIndexPercent(change) : null;
}

const NY_MARKET_CARD_INDEXES = [
    ["S&P", ["sp500", "sandp500"]],
    ["SOX", ["sox"]],
    ["Dow", ["dow", "dowjones"]],
    ["Nasdaq", ["nasdaq", "nasdaqcomposite", "ixic"]],
    ["Russell", ["russell2000"]],
] as const;

export function NYMarketCardSummary({ row }: { row: Extract<NewsStreamItem, { report_type: "ny_market_daily" }> }) {
    const indexes = NY_MARKET_CARD_INDEXES
        .map(([name, aliases]) => [name, indexMove(row, [...aliases])] as const)
        .filter((item): item is readonly [(typeof NY_MARKET_CARD_INDEXES)[number][0], string] => item[1] !== null);
    return <><div className="ny-market-indexes">{indexes.map(([name, value]) => <span key={name}>{name} {value}</span>)}</div><ul className="sector-summary-bullets">{row.summary_bullets.slice(0, 6).map((bullet, index) => <li key={index}>{bullet}</li>)}</ul></>;
}

export function NYMarketDetail({ row }: { row: Extract<NewsStreamItem, { report_type: "ny_market_daily" }> }) {
    return <div className="sector-report-detail ny-market-report-detail"><h2>{row.title}</h2><dl><dt>作成日時</dt><dd>{dateTime(row.sort_at)}</dd><dt>レポート日 JST</dt><dd>{row.report_date_jst.replaceAll("-", "/")}</dd><dt>対象NY市場営業日</dt><dd>{row.market_session_date.replaceAll("-", "/")}</dd><dt>市場状態</dt><dd>{row.market_status}</dd></dl><h3>Full Report</h3><SectorReportMarkdown markdown={normalizeNyIndexMarkdown(row.report_markdown)} reportType="ny_market_daily" /><h3>Sources</h3><ul className="sector-source-list">{row.sources.map((source, index) => <li key={`${source.url}-${index}`}>{isSafeSourceUrl(source.url) ? <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a> : source.title}<small>{source.publisher}{source.published_at ? ` / ${sourceDate(source.published_at)}` : ""}</small></li>)}</ul></div>;
}

function SectorDetail({ row }: { row: Extract<NewsStreamItem, { report_type: "sector_weekly" }> }) {
    return <div className="sector-report-detail"><h2>{row.title}</h2><dl><dt>作成日時</dt><dd>{dateTime(row.sort_at)}</dd><dt>対象期間</dt><dd>{dateTime(row.period_start)} ～ {dateTime(row.period_end)}</dd><dt>業種</dt><dd>{String(row.sector_code).padStart(2, "0")} {row.sector_name}</dd><dt>重要度</dt><dd>{row.importance}</dd><dt>総合方向</dt><dd>{row.direction}</dd><dt>Source</dt><dd>{row.sources.length}件</dd></dl><h3>Summary</h3><ul className="sector-summary-bullets">{row.summary_bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}</ul><h3>Full Report</h3><SectorReportMarkdown markdown={row.full_report_md} reportType="sector_weekly" />
        <h3>注目銘柄</h3>{row.watchlist_companies.length ? <ol>{row.watchlist_companies.map((company) => <li key={company.code}><Link href={`/?ticker=${company.code}`}>{company.code} {company.name}</Link> <span className={`news-badge direction-${company.direction}`}>{company.direction}</span></li>)}</ol> : <p>該当なし</p>}
        <h3>翌週以降の監視ポイント</h3>{row.next_week_watchpoints.length ? <ul>{row.next_week_watchpoints.map((item, i) => <li key={i}>{item}</li>)}</ul> : <p>該当なし</p>}
        <h3>見落とし候補</h3>{row.missed_candidates.length ? <ul>{row.missed_candidates.map((item, i) => <li key={i}>{item}</li>)}</ul> : <p>該当なし</p>}
        <h3>Sources</h3><ul className="sector-source-list">{row.sources.map((source, index) => <li key={`${source.url}-${index}`}>{isSafeSourceUrl(source.url) ? <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a> : source.title}<small>{source.source_name} / {source.source_type}{source.published_at ? ` / ${sourceDate(source.published_at)}` : ""}</small></li>)}</ul>
    </div>;
}
