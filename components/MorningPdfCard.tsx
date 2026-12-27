"use client";

import React, { useEffect, useRef, useState } from "react";
import { createSupabaseBrowser } from "@/lib/supabase-browser";
import { listMorningIssues, readMorningPdf, type MorningIssue } from "@/lib/morning-pdf";

export default function MorningPdfCard({ lastSeen }: { lastSeen: string }) {
    const [issues, setIssues] = useState<MorningIssue[]>([]);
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
                const data = await listMorningIssues();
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
    const issue = issues[0];
    if (!issue) return null;
    const title = "朝刊マーケットレポート";

    const download = async () => {
        const version = sessionVersion.current;
        setBusy(true);
        setError(false);
        try {
            const pdf = await readMorningPdf(issue);
            if (version !== sessionVersion.current) return;
            const link = document.createElement("a");
            link.href = URL.createObjectURL(pdf);
            link.download = "朝刊マーケットレポート_" + issue.issue_date.replaceAll("-", "") + ".pdf";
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
    return <article className="news-card ny-market-report-card" style={{ cursor: "default" }} aria-label={title}>
        <div className="news-card-meta">
            <span>最新号</span>
            <time dateTime={issue.issue_date}>{issue.issue_date.replaceAll("-", "/")}号</time>
            {lastSeen && Date.parse(issue.published_at) > Date.parse(lastSeen) && <b className="new-badge">NEW</b>}
        </div>
        <h2>{title}</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <button type="button" onClick={download} disabled={busy}
                style={{ background: "#5535a2", color: "#fff", border: 0, borderRadius: 5, padding: "7px 12px", cursor: busy ? "wait" : "pointer" }}>
                {busy ? "取得中…" : "PDFをダウンロード"}
            </button>
            <span className="news-card-meta">{issue.page_count}ページ・{(issue.byte_count / 1048576).toFixed(1)} MB</span>
        </div>
        {error && <p role="alert">PDFを取得できませんでした。ログイン状態を確認して再度お試しください。</p>}
    </article>;
}
