"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import { safe, challenge, hypothesis, type Version } from "@/lib/discovery/research";
import { finite } from "@/lib/discovery/math";
import { bridge } from "@/lib/discovery/bridge";
export const fmt = (n: unknown, d = 2) =>
  finite(n) ? n.toLocaleString("ja-JP", { maximumFractionDigits: d }) : "—";
export const jst = (t?: string) =>
  t ? new Date(t).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) : "未確認";
export const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
export function Evidence({ href, label }: { href: string; label: string }) {
  const url = safe(href);
  return url ? (
    <a href={url} rel="noopener noreferrer" target="_blank" style={{ textDecoration: "underline" }}>
      {label} ↗
    </a>
  ) : (
    <span>{label}（URL未確認）</span>
  );
}
export function Analysis({ row: v, peers = [] }: { row: Version; peers?: number[] }) {
  const b = v.body,
    sensitivity = bridge(b, b.basis),
    h = hypothesis(v),
    a = challenge(v, peers),
    late = v.review_on < today();
  return (
    <section style={{ whiteSpace: "normal", lineHeight: 1.75, overflowWrap: "anywhere", fontSize: 14 }}>
      <strong>
        {v.ticker} {b.name}　{v.stage}　{late ? "要確認" : ""}
      </strong>
      <div>
        {jst(v.frozen)} 保存　{v.tags.join(" / ") || "探索継続"}
      </div>
      <p>
        {h.reason}。{b.facts?.length ? "" : "原資料未確認。"}
        {h.text}
      </p>
      {b.facts?.map((f) => (
        <article
          key={f.key}
          style={{ padding: "8px 12px", borderLeft: "3px solid var(--accent,#458acf)", marginBottom: 12 }}
        >
          <strong>
            {f.axis}　{f.level}
          </strong>
          　<small>{f.scope}</small>
          <div>従来　{f.before}</div>
          <div>今回　{f.change}</div>
          <div>経路　{f.path}</div>
          <div>反証　{f.risk}</div>
          <div>
            次回　{f.next}（仮見直し日 {f.review}）
          </div>
          {f.sources.map((s) => (
            <div key={s.url}>
              <Evidence href={s.url} label={s.date + " " + s.title + " " + s.at + " " + s.speaker} />
            </div>
          ))}
        </article>
      ))}
      <details open={!b.facts}>
        <summary>判断根拠と算定表</summary>
        <div>
          価格日 {b.price_as_of ?? "未取得"}　終値 {fmt(b.price)} 円　予想PER {fmt(b.per)} 倍　予想配当利回り{" "}
          {fmt(b.yield)}％（内訳未確認）
        </div>
        <div>
          20日　{fmt(b.price)} ÷（{fmt(b.base)} × {fmt(b.factor, 6)}）− 1 ＝ {fmt(b.r20)}％　{v.audit}　既存値{" "}
          {fmt(b.raw20)}％
        </div>
        <div>
          営業利益加速 {fmt(b.op)} pt　売上加速 {fmt(b.sales)} pt　実績基準 {b.financial_as_of ?? "不明"}　予想基準{" "}
          {b.forecast_as_of ?? "不明"}
        </div>
        <div>
          出所　スクリーナー {b.universe_date}・日次株価。案件の会社計画への反映と市場予想は個別記載を除き未照合。
        </div>
        {b.basis?.entries && (
          <div>
            予想修正履歴　{b.basis.period} 期　
            {Object.entries(b.basis.entries).map(([k, e]) => {
              const label = (
                {
                  eps: "EPS",
                  sales: "売上",
                  net_income: "純利益",
                  ordinary_profit: "経常利益",
                  operating_profit: "営業利益",
                } as Record<string, string>
              )[k];
              const n = e?.value;
              return (
                <span key={k}>
                  {label} {finite(n) ? fmt(n / (k === "eps" ? 1 : 1e8)) : "—"}
                  {k === "eps" ? "円" : "億円"}（{e?.date}）　
                </span>
              );
            })}
          </div>
        )}
        {!late && sensitivity && (
          <div>
            <strong>現在値から逆算</strong>　同じ価格日の同業種・正の予想PER（自社を含む {b.basis?.count}{" "}
            社）の中央値 {fmt(sensitivity.median)} 倍を仮定。
            {sensitivity.required?.map((r) => (
              <div key={r.k}>
                3年後に株価が{r.k}倍になる条件　EPS {fmt(r.eps)}円、会社予想 {fmt(sensitivity.eps)} 円から年率{" "}
                {fmt(r.growth)}％（配当除外）
              </div>
            ))}
            {sensitivity.cases.length > 0 && (
              <details>
                <summary>営業利益の感応度と3年後の株価（仮定）</summary>
                最新の通期修正幅の絶対値だけ3年かけて営業利益が減少・横ばい・増加すると仮定。売上、純利益への換算比率、株数は固定。出口は業種の予想PERの第1・第2・第3四分位。平常利益、普通配当とCFが未確認のため参考試算。
                {sensitivity.cases.map((c) => (
                  <div key={c.name}>
                    <b>
                      {c.name}　{fmt(c.exit)}倍 × F3 EPS ＝ {fmt(c.price?.target)}円（{fmt(c.price?.pricePct)}％）
                    </b>
                    {c.years.map((y) => (
                      <div key={y.end}>
                        {y.end}　売上 {fmt(y.sales)}、営利 {fmt(y.op)}（{fmt(y.margin)}％）、純利 {fmt(y.net)}{" "}
                        億円、EPS {fmt(y.eps)} 円
                      </div>
                    ))}
                  </div>
                ))}
              </details>
            )}
          </div>
        )}
        <div>
          比較点 {fmt(a.score.points)} / 評価可能 {a.score.possible} 点　全体 {fmt(a.score.points)}〜
          {fmt(a.score.max)} 点。{a.reason.join("、") || "未採点"}
        </div>
        {a.peers.n > 0 && (
          <div>
            同業種の正の予想PER {a.peers.n}社　四分位 {fmt(a.peers.low)} / {fmt(a.peers.median)} /{" "}
            {fmt(a.peers.high)} 倍。業種だけで出口倍率を決めない。
          </div>
        )}
        {!late && h.plans?.length ? (
          h.plans.map((p) => (
            <div key={p.name}>
              {p.name}　PEG3 {fmt(p.result?.multiple?.peg)}　目標 {fmt(p.result?.value?.target)}円　配当込み{" "}
              {fmt(p.result?.value?.totalPct)}%
              {p.result?.projected.map((y) => (
                <div key={y?.end}>
                  {y?.end} 売上 {fmt(y?.sales)} 営利 {fmt(y?.op)} EPS {fmt(y?.eps)} FCF {fmt(y?.fcf)}
                </div>
              ))}
            </div>
          ))
        ) : (
          <div>
            弱気・基本・強気のF0〜F3、PEG3、目標株価と下振れは
            {late ? "期限超過のため再確認" : "未算定。事業別単価・費用・正常EPSと出口倍率の根拠が不足"}。
          </div>
        )}
      </details>
      <div>
        調査するKPI候補　{h.profile.demand} ／ {h.profile.cost}（業種から仮置き）
      </div>
      {!b.facts && (
        <>
          <div>反証　{a.risk}</div>
          <div>次回　{h.next}</div>
        </>
      )}
      <div>
        見直し期限 {v.review_on}　{b.keys?.length ? "既存カタリスト " + b.keys.length + "件を参照" : ""}
      </div>
      {b.docs?.length ? (
        <details>
          <summary>新着資料 {b.docs.length} 件（読解待ち）</summary>
          {b.docs.map((d) => (
            <div key={d.id}>
              {jst(d.published)}　<Evidence href={d.url} label={d.title || d.kind} />
              　検出 {jst(d.seen)}
            </div>
          ))}
        </details>
      ) : null}
      {b.orders?.length ? (
        <details>
          <summary>受注の参考履歴</summary>
          {b.orders.map((o, i) => (
            <div key={i}>
              {o.date} {o.period} {o.metric} {fmt(o.value)} {o.unit}
            </div>
          ))}
        </details>
      ) : null}
      {b.changes?.map((c, i) => (
        <div key={i}>
          保有開示 {c.doc} {c.class} {jst(c.filed)}　{fmt(c.prev)} → {fmt(c.pct)}％
        </div>
      ))}
    </section>
  );
}
export default function DiscoveryDetail({ ticker, expanded = false }: { ticker: string; expanded?: boolean }) {
  const [data, set] = useState<{ versions: Version[]; peers: { per: number }[] } | null>(null),
    [error, fail] = useState(false),
    [open, toggle] = useState(expanded);
  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    fail(false);
    fetch("/api/discovery?ticker=" + encodeURIComponent(ticker), { cache: "no-store", signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const json = await r.json();
        if (!ac.signal.aborted) set(json);
      })
      .catch(() => {
        if (!ac.signal.aborted) fail(true);
      });
    return () => ac.abort();
  }, [ticker, open]);
  const versions = data?.versions.filter((v) => v.ticker === ticker);
  return (
    <details
      open={open}
      onToggle={(e) => toggle(e.currentTarget.open)}
      style={{
        background: "var(--card-bg)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: 12,
        margin: "10px 0",
        fontSize: 14,
      }}
    >
      <summary style={{ cursor: "pointer" }}>自律探索　仮説と判断履歴</summary>
      {error
        ? "探索データを取得できません"
        : !versions
          ? "読み込み中…"
          : !versions.length
            ? "未登録"
            : versions.map((v, i) =>
                i === 0 ? (
                  <Analysis key={v.id} row={v} peers={data!.peers.map((p) => p.per).filter((p) => p > 0)} />
                ) : (
                  <details key={v.id}>
                    <summary>
                      旧版 {jst(v.frozen)}　{v.stage}
                    </summary>
                    <Analysis row={v} />
                  </details>
                ),
              )}
      <Link href={expanded ? "/?ticker=" + ticker : "/screening/discovery"}>
        {expanded ? "企業詳細・既存カタリストを開く" : "自律探索一覧へ"}
      </Link>
    </details>
  );
}
