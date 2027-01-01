"use client";

import React, { useEffect, useRef, useState } from "react";
import { createSupabaseBrowser } from "@/lib/supabase-browser";

export type Catalyst = {
    event_key: string; timing: string; stage: string; title: string; note: string;
    impact: string | null; basis: string; rationale: string; review_after: string;
    source_label: string; source_url: string; more_label: string | null;
    more_url: string | null; checked_on: string;
};

function Source({ href, label }: { href: string | null; label: string | null }) {
    if (!href || !label || !/^https:\/\//i.test(href)) return null;
    return <a href={href} target="_blank" rel="noopener noreferrer" style={{color:"#93c5fd",textDecoration:"underline"}}>{label} ↗</a>;
}

const GAP = 32;
const MIN_TIMING = 112;
const MIN_EVENT = 112;
const MIN_IMPACT = 128;

function useColumnWidth(key: string) {
    const [value, setValue] = useState<number | null>(null);
    useEffect(() => {
        try {
            const saved = Number(localStorage.getItem(key));
            if (Number.isFinite(saved) && saved > 0) setValue(saved);
        } catch { /* Storage may be disabled. */ }
    }, [key]);

    function save(next: number | null) {
        setValue(next);
        try {
            if (next === null) localStorage.removeItem(key);
            else localStorage.setItem(key, String(next));
        } catch { /* Keep the in-memory width. */ }
    }
    return { value, preview: setValue, save };
}

type ColumnBarProps = {
    label: string;
    column: ReturnType<typeof useColumnWidth>;
    width: number;
    min: number;
    max: number;
    reverse?: boolean;
};

function ColumnBar({ label, column, width, min, max, reverse }: ColumnBarProps) {
    const drag = useRef<{ id: number; x: number; width: number; original: number | null } | null>(null);
    const direction = reverse ? -1 : 1;
    const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
    function resize(e: React.PointerEvent, finish: boolean) {
        const start = drag.current;
        if (!start || start.id !== e.pointerId) return;
        const next = clamp(start.width + direction * (e.clientX - start.x));
        if (finish) {
            drag.current = null;
            if (next === start.width) column.preview(start.original);
            else column.save(next);
        } else column.preview(next);
    }

    return <span className="cv-splitter" role="separator" tabIndex={0}
        aria-label={label} aria-orientation="vertical"
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-valuetext={`${width}px`}
        title="左右にドラッグして列幅を調整（ダブルクリックで元に戻す）"
        onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, x: e.clientX, width, original: column.value };
        }}
        onPointerMove={e => resize(e, false)}
        onPointerUp={e => resize(e, true)}
        onLostPointerCapture={() => {
            if (drag.current) column.preview(drag.current.original);
            drag.current = null;
        }}
        onKeyDown={e => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            column.save(clamp(width + direction * (e.key === "ArrowLeft" ? -8 : 8)));
        }}
        onDoubleClick={() => column.save(null)}
    >
        <svg aria-hidden="true" width="28" height="26" viewBox="0 0 28 26" fill="currentColor">
            <path d="M3 13l5-5v10zM25 13l-5-5v10z"/>
            <path d="M12 6v14M16 6v14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        </svg>
    </span>;
}

export function CatalystRows({ rows, today }: { rows: Catalyst[]; today: string }) {
    if (!rows.length) return null;
    return <CatalystList rows={rows} today={today} />;
}

function CatalystList({ rows, today }: { rows: Catalyst[]; today: string }) {
    const header = useRef<HTMLDivElement>(null);
    const [headerWidth, setHeaderWidth] = useState(0);
    const timing = useColumnWidth("cv.catalysts.timingWidth");
    const impact = useColumnWidth("cv.catalysts.impactWidth");
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setHeaderWidth(Math.floor(entry.contentRect.width)));
        observer.observe(header.current!);
        return () => observer.disconnect();
    }, []);

    // The event takes the remaining space. Never overwrite saved sizes when the panel narrows.
    const available = Math.max(MIN_TIMING + MIN_IMPACT, headerWidth - 2 * GAP - MIN_EVENT);
    const timingWidth = Math.max(MIN_TIMING, Math.min(timing.value ?? 184, 480, available - MIN_IMPACT));
    const impactWidth = Math.max(MIN_IMPACT, Math.min(impact.value ?? Math.round(headerWidth * 0.28), available - timingWidth));
    const style = {
        "--cv-gap": `${GAP}px`,
        "--cv-timing": `${timingWidth}px`,
        "--cv-impact": `${impactWidth}px`,
    } as React.CSSProperties;
    const checked = rows.reduce((d, r) => r.checked_on < d ? r.checked_on : d, rows[0].checked_on);
    return <section className="cv-catalysts" aria-label="今後のカタリスト" style={style}>
        <style>{`
        .cv-catalysts{max-width:100cqw;margin:14px 0;background:var(--card-bg);color:var(--text);border:1px solid var(--border);border-radius:8px;overflow:hidden;font-size:13px;line-height:1.55;container-type:inline-size}
        .cv-catalysts .cv-cap{padding:9px 12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px}
        .cv-catalysts .cv-hint{margin-right:auto;margin-left:8px}
        .cv-catalysts .cv-cols{display:grid;grid-template-columns:var(--cv-timing) minmax(0,1fr) var(--cv-impact);gap:var(--cv-gap);padding:9px 12px;overflow-wrap:anywhere;text-align:left}
        .cv-catalysts .cv-th{background:var(--header-bg);font-size:12px}
        .cv-catalysts .cv-cols>span:not(:last-child){position:relative}
        .cv-catalysts summary>span:not(:last-child):after{content:"";position:absolute;right:calc(4px - var(--cv-gap) / 2);top:-9px;bottom:-9px;width:1px;background:var(--border)}
        .cv-catalysts .cv-splitter{position:absolute;left:calc(100% - 4px);top:-9px;bottom:-9px;width:var(--cv-gap);display:grid;place-items:center;cursor:col-resize;touch-action:none;user-select:none}
        .cv-catalysts .cv-splitter svg{pointer-events:none;color:#112d52;background:#b8dcff;border-radius:5px}
        .cv-catalysts .cv-splitter:is(:hover,:focus-visible,:active) svg{background:#fff;box-shadow:0 0 0 2px #60a5fa}
        .cv-catalysts small{display:block;color:var(--text-dim);font-size:12px}
        .cv-catalysts summary{cursor:pointer;list-style:none;border-bottom:1px solid var(--border)}
        .cv-catalysts summary::-webkit-details-marker{display:none}
        .cv-catalysts summary:hover,.cv-catalysts details[open]{background:var(--row-hover)}
        .cv-catalysts summary:focus-visible{outline:2px solid #93c5fd;outline-offset:-3px}
        .cv-catalysts summary>span:first-child:before{content:"▸ ";color:#93c5fd}
        .cv-catalysts details[open] summary>span:first-child:before{content:"▾ "}
        .cv-catalysts .cv-evidence{padding:10px 12px;border-bottom:1px solid var(--border);overflow-wrap:anywhere}
        .cv-catalysts .cv-links{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:5px}
        @container (max-width:500px){
          .cv-catalysts .cv-cols{grid-template-columns:minmax(0,1fr) minmax(110px,42%);gap:9px}
          .cv-catalysts .cv-th,.cv-catalysts .cv-hint,.cv-catalysts summary>span:not(:last-child):after{display:none}
          .cv-catalysts summary>span:first-child{grid-column:1/-1;color:#93c5fd}
          .cv-catalysts summary>span:first-child small{display:inline;margin-left:8px}
        }
        `}</style>
        <div className="cv-cap">
            <strong>今後のカタリスト　{rows.length}件</strong>
            <small className="cv-hint">矢印を左右にドラッグして列幅を調整</small>
            <small>資料確認日 {checked.replace(/-/g, "/")}</small>
        </div>
        <div ref={header} className="cv-cols cv-th">
            <span>発生予定<ColumnBar label="発生予定とイベントの列幅を調整" column={timing}
                width={timingWidth} min={MIN_TIMING} max={Math.min(480, available - impactWidth)} /></span>
            <span>イベント<ColumnBar label="イベントと利益寄与の見込みの列幅を調整" column={impact}
                width={impactWidth} min={MIN_IMPACT} max={available - timingWidth} reverse /></span>
            <span>利益寄与の見込み</span>
        </div>
        {rows.map(r => {
            const stale = r.review_after < today;
            const amount = stale ? null : r.impact;
            return <details key={r.event_key}>
                <summary className="cv-cols">
                    <span>{r.timing}<small style={stale ? {color:"var(--warning)"} : undefined}>{stale ? "要確認" : r.stage}</small></span>
                    <span><strong>{r.title}</strong><small>{r.note}</small></span>
                    <span><strong style={{color:amount ? (/^[−-]/.test(amount) ? "var(--danger)" : "var(--success)") : "inherit"}}>{amount ?? "—"}</strong>
                    <small>{stale ? "予定期間経過" : r.basis}</small></span>
                </summary>
                <div className="cv-evidence">{r.rationale}
                    <div className="cv-links"><Source href={r.source_url} label={r.source_label}/><Source href={r.more_url} label={r.more_label}/></div>
                </div>
            </details>;
        })}
        <small style={{padding:"7px 12px"}}>行を開くと根拠と出典を確認できます。金額は会社予想に含まれる場合があります。</small>
    </section>;
}

export default function CompanyCatalysts({ ticker }: { ticker: string }) {
    const [rows, setRows] = useState<Catalyst[] | null>(null);
    const [error, setError] = useState(false);
    const [attempt, retry] = useState(0);
    useEffect(() => {
        if (!/^[0-9A-Z]{4}$/.test(ticker)) return;
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            try {
                const result = await createSupabaseBrowser().from("company_catalysts")
                    .select("event_key,timing,stage,title,note,impact,basis,rationale,review_after,source_label,source_url,more_label,more_url,checked_on")
                    .eq("ticker", ticker).eq("archived", false)
                    .order("sort_date").order("event_key").abortSignal(signal);
                if (signal.aborted) return;
                if (result.error) setError(true);
                else setRows(result.data ?? []);
            } catch {
                if (!signal.aborted) setError(true);
            }
        }
        void load();
        return () => controller.abort();
    }, [ticker, attempt]);
    if (error) return <div role="status">カタリストを取得できませんでした。 <button type="button" onClick={() => { setError(false); retry(n => n + 1); }}>再読込</button></div>;
    if (!rows?.length) return null;
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    return <CatalystRows rows={rows} today={today} />;
}
