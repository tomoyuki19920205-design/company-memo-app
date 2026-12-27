"use client";

import React, { useEffect, useState } from "react";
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

export function CatalystRows({ rows, today }: { rows: Catalyst[]; today: string }) {
    if (!rows.length) return null;
    const checked = rows.reduce((d, r) => r.checked_on < d ? r.checked_on : d, rows[0].checked_on);
    return <section className="cv-catalysts" aria-label="今後のカタリスト">
        <style>{`
        .cv-catalysts{margin:14px 0;background:var(--card-bg);color:var(--text);border:1px solid var(--border);border-radius:8px;overflow:hidden;font-size:13px;line-height:1.55;container-type:inline-size}
        .cv-catalysts .cv-cap{padding:9px 12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px}
        .cv-catalysts .cv-cols{display:grid;grid-template-columns:minmax(102px,22%) minmax(0,1fr) minmax(128px,28%);gap:9px;padding:9px 12px;overflow-wrap:anywhere}
        .cv-catalysts .cv-cols>span:last-child{text-align:right}
        .cv-catalysts .cv-th{background:var(--header-bg);font-size:12px}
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
          .cv-catalysts .cv-cols{grid-template-columns:minmax(0,1fr) minmax(110px,42%)}
          .cv-catalysts .cv-th{display:none}
          .cv-catalysts summary>span:first-child{grid-column:1/-1;color:#93c5fd}
          .cv-catalysts summary>span:first-child small{display:inline;margin-left:8px}
        }
        `}</style>
        <div className="cv-cap"><strong>今後のカタリスト　{rows.length}件</strong><small>資料確認日 {checked.replace(/-/g, "/")}</small></div>
        <div className="cv-cols cv-th" aria-hidden="true"><span>発生予定</span><span>イベント</span><span>利益寄与の見込み</span></div>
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
