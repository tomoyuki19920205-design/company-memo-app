"use client";
import { publicationLabel } from "@/lib/news-publication";

import Link from "next/link";
import type { LatestNewsScanRun, NewsEvent } from "@/types/news";
import { isSafeSourceUrl } from "@/lib/news-filter";

const dateTime = (value: string) => new Intl.DateTimeFormat("ja-JP", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));

type Props = {
    ticker: string;
    rows: NewsEvent[];
    scan: LatestNewsScanRun | null;
    loading: boolean;
    failures: { articles: boolean; scan: boolean };
};

export default function CompanyNewsSection({ ticker, rows, scan, loading, failures }: Props) {
    const scanUnavailable = failures.scan || (scan && !Number.isFinite(Date.parse(scan.checked_at)));
    return (
        <section className="company-news-section" aria-labelledby="company-news-title">
            <div className="company-news-heading">
                <div>
                    <h2 id="company-news-title">ニュース</h2>
                    {!loading && (scanUnavailable
                        ? <span role="status" className="news-last-checked">ニュースのチェック状況を取得できませんでした</span>
                        : scan && <span className="news-last-checked">
                            {scan.status === "failed" ? "直近のニュースチェックに失敗しました" :
                                <>最終ニュースチェック: {dateTime(scan.checked_at)} · 新規ニュース {scan.items_found}件</>}
                        </span>)}
                </div>
                <Link href={`/news?ticker=${encodeURIComponent(ticker)}`}>すべて見る</Link>
            </div>
            {loading ? <p className="news-empty">読み込み中...</p> :
                failures.articles ? <p role="status" className="news-empty">ニュースを取得できませんでした。再読み込みしてください。</p> :
                rows.length === 0 ? <p className="news-empty">{scanUnavailable || scan?.status === "failed"
                    ? "現在表示できる記事はありません。最新の収集状況は未確認です。" : "ニュースはまだありません"}</p> : (
                <div className="company-news-list">
                    {rows.map((row) => <article className={`company-news-row temporal-${row.temporal_status}`} key={row.event_id}>
                        <time>{publicationLabel(row)}</time>
                        {row.tags.includes("CN-CONTENT-FIRST-v1") ? <span>内容方針による利用候補／TDnet未照合</span> : <><span className={`news-badge direction-${row.direction}`}>{row.direction}</span><span className={`news-badge importance-${row.importance}`}>{row.importance}</span></>}
                        {isSafeSourceUrl(row.source_url) ? <a href={row.source_url} target="_blank" rel="noopener noreferrer">{row.headline}</a> : <span>{row.headline}</span>}
                        <p>{row.summary}</p>
                    </article>)}
                </div>
            )}
        </section>
    );
}
