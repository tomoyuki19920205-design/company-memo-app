"use client";

import React, { useEffect, useRef, useState } from "react";
import { createSupabaseBrowser } from "@/lib/supabase-browser";
import { isSecondVolume, listWeeklyIssues, readWeeklyPdf, type WeeklyIssue } from "@/lib/weekly-pdf";

export default function WeeklyPdfCard({ lastSeen }: { lastSeen: string }) {
    const [issues, setIssues] = useState<WeeklyIssue[]>([]);
    const [choice, setChoice] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const sessionVersion = useRef(0);
    useEffect(() => {
        let stopped = false;
        let request = 0;
        const refresh = async () => {
            if (stopped || document.hidden) return;
            const id = ++request;
            try {
                const data = await listWeeklyIssues();
                if (!stopped && id === request) setIssues(data);
            } catch {
                if (!stopped && id === request) setIssues([]);
            }
        };
        const { data: { subscription } } = createSupabaseBrowser().auth.onAuthStateChange(event => {
            if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
            sessionVersion.current++;
            request++;
            setIssues([]);
            setError(false);
            setChoice("");
            if (event !== "SIGNED_OUT") setTimeout(refresh, 0);
        });
        void refresh();
        const timer = window.setInterval(refresh, 300000);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            stopped = true;
            sessionVersion.current++;
            subscription.unsubscribe();
            clearInterval(timer);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, []);
    const issue = issues.find(row => row.issue_date === choice) ?? issues[0];
    if (!issue) return null;
    const secondVolume = isSecondVolume(issue);
    const title = secondVolume ? "東証33業種 週次レポート 後編（第14〜33業種）" : "東証33業種 週次レポート合本";

    const download = async () => {
        const version = sessionVersion.current;
        setBusy(true);
        setError(false);
        try {
            const pdf = await readWeeklyPdf(issue);
            if (version !== sessionVersion.current) return;
            const link = document.createElement("a");
            link.href = URL.createObjectURL(pdf);
            link.download = "東証33業種週次レポート_" + issue.issue_date.replaceAll("-", "") +
                (secondVolume ? "_後編14-33.pdf" : ".pdf");
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        } catch {
            if (version === sessionVersion.current) setError(true);
        } finally {
            setBusy(false);
        }
    };
    return <article className="news-card sector-report-card" style={{ cursor: "default" }} aria-label={title}>
        <div className="news-card-meta">
            <span>{issue === issues[0] ? "最新号" : "バックナンバー"}</span>
            <time dateTime={issue.issue_date}>{issue.issue_date.replaceAll("-", "/")}号</time>
            {lastSeen && Date.parse(issue.published_at) > Date.parse(lastSeen) && <b className="new-badge">NEW</b>}
        </div>
        <h2>{title}</h2>
        {secondVolume && <p>金属製品からサービス業までの20業種を収録しています。</p>}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            {issues.length > 1 && <select aria-label="週報の発行日" disabled={busy}
                value={issue.issue_date} onChange={e => { setChoice(e.target.value); setError(false); }}>
                {issues.map(row => <option key={row.issue_date} value={row.issue_date}>{row.issue_date.replaceAll("-", "/")}号{isSecondVolume(row) ? "（後編）" : ""}</option>)}
            </select>}
            <button type="button" onClick={download} disabled={busy}
                style={{ background: "#5535a2", color: "#fff", border: 0, borderRadius: 5, padding: "7px 12px", cursor: busy ? "wait" : "pointer" }}>
                {busy ? "取得中…" : "PDFをダウンロード"}
            </button>
            <span className="news-card-meta">{issue.page_count}ページ・{(issue.byte_count / 1048576).toFixed(1)} MB</span>
        </div>
        {error && <p role="alert">PDFを取得できませんでした。ログイン状態を確認して再度お試しください。</p>}
    </article>;
}
