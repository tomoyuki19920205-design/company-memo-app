"use client";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import {IRLead} from "./DiscoveryIR";
import { Comparison } from "./DiscoveryParallel";
import { safe, challenge, hypothesis, type Version } from "@/lib/discovery/research";
import { finite } from "@/lib/discovery/math";
import { bridge } from "@/lib/discovery/bridge";
import { diagnostics, historyCases, type Research } from "@/lib/discovery/profile";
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
function Findings({ row, data, peers }: { row: Version; data: Research; peers: number[] }) {
  const p = data.profile,
    cases = row.review_on >= today() ? historyCases(row.body, row.body.basis, p) : null;
  const d = diagnostics(row.body, p, peers);
  return (
    <>
      <details open={!!data.evidence.length}>
        <summary>資料の機械抽出　{data.coverage.parsed ?? 0} 件</summary>
        原典の読解・表や図の照合は別途必要です。質問や否定も含むため、候補語だけでは判断しません。
        {data.evidence.map((e) => (
          <article key={e.report.digest + e.url}>
            <Evidence href={e.report.url} label={jst(e.published) + " " + e.title} />　{e.state}　抽出{" "}
            {e.report.pages.length} / {e.report.total}ページ
            <div>
              文字が少ない・文字化け　
              {e.report.pages
                .filter((p) => p.unclear)
                .map((p) => p.page)
                .join("、") || "検出なし"}
            </div>
            {e.report.pages
              .filter((p) => p.topics.length)
              .map((p) => (
                <span key={p.page}>
                  p.{p.page} {p.topics.join("・")}　
                </span>
              ))}
            {e.report.sales.map((s, i) => (
              <div key={i}>
                月次売上指数候補 {s.period}　{fmt(s.ratio)}（p.{s.page}）
              </div>
            ))}
          </article>
        ))}
      </details>
      <details>
        <summary>事業・年次実績・受注・信用残　{jst(data.captured)} 取得</summary>
        最新取得分を表示。保存当時の判断には遡及しません。金額は百万円、受注は原典単位。利益区分・範囲の異なる行は単純合算できません。
        {p.segments?.map((s, i) => (
          <div key={i}>
            {s.period} {s.quarter}　{s.name}　売上 {fmt(s.sales)} ／ 利益 {fmt(s.profit)}　{s.currency} {s.scope}{" "}
            {s.basis} {s.source}
          </div>
        )) ?? <p>事業内訳未取得</p>}
        {p.history?.map((h) => (
          <div key={h.period}>
            {h.period} 通期　売上 {fmt(h.sales)}　営業利益 {fmt(h.op)}　{h.source}
          </div>
        ))}
        {p.perShare && (
          <div>
            1株指標 {p.perShare.date}　予想EPS {fmt(p.perShare.eps)} 円　配当予想 {fmt(p.perShare.dividend)}{" "}
            円（普通・特別未分離）　BPS {fmt(p.perShare.bps)} 円　{p.perShare.source}
          </div>
        )}
        {p.orders?.map((o, i) => (
          <div key={i}>
            {o.period} {o.segment_name}　受注 {fmt(o.orders_received)}　残高 {fmt(o.order_backlog)} {o.source_unit}
            　EDINET {o.doc_id}
          </div>
        ))}
        {p.credit?.map((c) => (
          <div key={c.date}>
            信用買残 {c.date}（公表 {c.published}） {fmt(c.shares)} 株　{fmt(c.yen)} 円
          </div>
        ))}
      </details>
      <details>
        <summary>過去の実績を使った3年試算　{cases ? "参考PEG3 " + fmt(cases[1].peg?.peg) : "条件未充足"}</summary>
        {cases ? (
          <>
            同一資料の会社予想を起点に、過去 {Math.min(p.history!.length, 5)}{" "}
            期の営業利益率の中央値で今期を補正。各期の売上伸び率と3年後の利益率に実績の各四分位を置き、利益率は等幅で変化。純利益換算率と株数を固定。出口は同業の予想PER。特別損益・税・連結変更・普通配当・FCFを未検証のため参考値。
            <br />
            {cases.map((c) => (
              <div key={c.name}>
                <strong>
                  {c.name}　売上年率 {fmt(100 * c.rate)}％　出口 {fmt(c.exit)}倍で {fmt(c.valuation?.target)}{" "}
                  円　配当除外 {fmt(c.valuation?.pricePct)}％
                </strong>
                {c.years.map((y, k) => (
                  <div key={y.end}>
                    F{k} {y.end}　売上 {fmt(y.sales)}　営利 {fmt(y.op)}　純利 {fmt(y.net)} 億円　EPS {fmt(y.eps)}{" "}
                    円
                  </div>
                ))}
                EPS年率 {fmt(c.peg?.g)}％　参考PEG3 {fmt(c.peg?.peg)}　{c.peg?.band ?? "適用外"}　F1 PER{" "}
                {fmt(c.peg?.per1)}倍　営業利益3期連続10％成長 {c.growth10 ? "仮定上該当" : "非該当"}
              </div>
            ))}
          </>
        ) : (
          <>
            同一開示の予想4項目、価格とEPSの整合、同じ決算月の連続4期、利益率、確認期限を点検。確認できるまで保留。
          </>
        )}
      </details>
      {row.review_on >= today() && (
        <details>
          <summary>
            7軸の比較　{fmt(d.points.points)} / 評価可能 {d.points.possible} 点
          </summary>
          {d.axes.map(([axis, r, why]) => (
            <div key={axis}>
              {axis}　{r == null ? "未評価" : r + " / 4"}　{why}
            </div>
          ))}
          最新の補助指標を含む参考点。上昇確率への換算はしません。
        </details>
      )}
    </>
  );
}
export function Analysis({
  row: v,
  peers = [],
  research,
}: {
  row: Version;
  peers?: number[];
  research?: Research;
}) {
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
          <IRLead facts={[f]}/>
          {f.sources.map((s) => (
            <div key={s.url}>
              <Evidence href={s.url} label={s.date + " " + s.title + " " + s.at + " " + s.speaker} />
            </div>
          ))}
        </article>
      ))}
      {research?.ticker === v.ticker && <Findings row={v} data={research} peers={peers} />}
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
          財務・同業比較点 {fmt(a.score.points)} / 評価可能 {a.score.possible} 点　全体 {fmt(a.score.points)}〜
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
  const [data, set] = useState<{ versions: Version[]; peers: { per: number }[]; research?: Research } | null>(
      null,
    ),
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
      {open&&!!versions?.length&&<Comparison ticker={ticker} inputs={versions[0]?.body}/>}
      {error
        ? "探索データを取得できません"
        : !versions
          ? "読み込み中…"
          : !versions.length
            ? "未登録"
            : versions.map((v, i) =>
                i === 0 ? (
                  <Analysis
                    key={v.id}
                    row={v}
                    research={data!.research}
                    peers={data!.peers.map((p) => p.per).filter((p) => p > 0)}
                  />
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
