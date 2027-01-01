"use client";
import { useEffect, useState, Fragment } from "react";
import Link from "next/link";
import { normalizeColumnOrder, moveColumn } from "@/lib/screener-column-preferences";
import { finite, distribution } from "@/lib/discovery/math";
import { business, hypothesis, type Version } from "@/lib/discovery/research";
import DiscoveryDetail, { fmt, today, jst } from "./DiscoveryDetail";

const tabs = [
  "総合",
  "資料確認あり",
  "複合条件",
  "業績急変",
  "供給不足",
  "海外先行",
  "経営転換",
  "還元予兆",
  "高配当成長",
  "TOB・大口",
  "株価・需給",
  "低PEG（単年）",
  "カタリスト",
  "見送り",
  "撤回",
  "検証成績",
  "未取得",
  "要確認",
];
const labels = {
  sector: "業種",
  op: "営利加速 pt",
  sales: "売上加速 pt",
  r20: "20日 %",
  per: "予想PER",
  yield: "予想配当 %",
  growth: "予想売上成長 %",
  cap: "時価総額 億円",
  turnover: "売買代金 億円",
  peg: "PEG3",
  down: "弱気試算 %",
  required: "株価維持に必要なEPS年成長 %",
  first_seen: "初回検出",
  review_on: "確認期限",
};
type Row = Version["body"] & Omit<Version, "body" | "position"> & { peg: number | null; down: number | null };
type Note = { id: number; day: string; ticker: string; kind: string; discovery_reads: unknown[] };
type Run = {
  state: string;
  finished: string;
  mode: string;
  next_at: string;
  reason: string;
  stats: Record<string, number>;
};
type Data = { runs: Run[]; rows: Row[]; notes: Note[] };
type Result = {
  origin: string;
  net_pct: number | null;
  benchmark_pct: number | null;
  horizon: number;
  lag: number;
  discovery_versions: { stage: string };
};
const columns = Object.keys(labels) as (keyof typeof labels)[];
const key = "discovery.columns.1";
function Results() {
  const [rows, set] = useState<Result[]>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    fetch("/api/discovery?results=1")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((v) => set(v.results))
      .catch(() => fail(true));
  }, []);
  if (!rows) return <p>{failed ? "成績の取得に失敗" : "成績を照合中…"}</p>;
  return (
    <section>
      <h2>検証成績</h2>価格同士・円建て。翌営業日始値から、往復0.20％控除。主期間120営業日。末尾1,000観測まで。
      {!rows.length ? (
        <p>評価期間が未経過、または照合待ちです。</p>
      ) : (
        [...new Set(rows.map((r) => [r.origin, r.lag, r.horizon, r.discovery_versions.stage].join("/")))].map(
          (k) => {
            const group = rows.filter(
              (r) => [r.origin, r.lag, r.horizon, r.discovery_versions.stage].join("/") === k,
            );
            const d = distribution(group.map((r) => r.net_pct).filter(finite)),
              ex = distribution(
                group.flatMap((r) =>
                  finite(r.net_pct) && finite(r.benchmark_pct) ? [r.net_pct - r.benchmark_pct] : [],
                ),
              );
            return (
              <p key={k}>
                {k}（起点 / 遅延 / 日数 / 判定）{d.n}件　平均 {fmt(d.mean)}％　中央値 {fmt(d.median)}％　対TOPIX{" "}
                {fmt(ex.mean)}pt　上位5％除外 {fmt(d.trim)}％
              </p>
            );
          },
        )
      )}
    </section>
  );
}
export default function Discovery() {
  const [data, set] = useState<Data>(),
    [failed, fail] = useState(false),
    [tab, choose] = useState("総合"),
    [q, search] = useState(""),
    [stage, select] = useState(""),
    [page, go] = useState(0),
    [focus, show] = useState(""),
    [order, reorder] = useState<string[]>(columns),
    [sort, by] = useState(""),
    [asc, flip] = useState(false),
    [min, lower] = useState(""),
    [max, upper] = useState(""),
    [range, filter] = useState<string>("cap"),
    [reload, retry] = useState(0),
    [readError, report] = useState(false);
  useEffect(() => {
    try {
      reorder(normalizeColumnOrder(JSON.parse(localStorage.getItem(key) ?? "null"), columns));
    } catch {}
    const ac = new AbortController();
    fail(false);
    fetch("/api/discovery", { cache: "no-store", signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Data) => {
        if (ac.signal.aborted) return;
        for (const row of d.rows) {
          const p = row.plans && hypothesis({ ...row, position: 0, body: row }).plans;
          row.peg = p?.find((t) => t.name === "基本")?.result?.multiple?.peg ?? null;
          row.down = p?.find((t) => t.name === "弱気")?.result?.value?.pricePct ?? row.down ?? null;
        }
        set(d);
      })
      .catch(() => {
        if (!ac.signal.aborted) fail(true);
      });
    return () => ac.abort();
  }, [reload]);
  if (failed)
    return (
      <p role="alert">
        閲覧権限または取得状況を確認できません。<button onClick={() => retry(reload + 1)}>再取得</button>
      </p>
    );
  if (!data) return <p>探索台帳を照合中…</p>;
  const { runs, rows, notes } = data,
    last = runs.find((r) => r.state === "ok" && r.stats.total),
    s = last?.stats;
  function open(t: string) {
    choose(t);
    go(0);
    show("");
  }
  async function read(n: Note) {
    try {
      const r = await fetch("/api/discovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: n.id }),
      });
      if (!r.ok) throw Error();
      set({ ...data!, notes: notes.map((a) => (a.id === n.id ? { ...a, discovery_reads: [true] } : a)) });
      report(false);
    } catch {
      report(true);
    }
  }
  const metric = (r: Row, k: string) => {
    const v = r[k as keyof Row];
    return finite(v) ? v / (["cap", "turnover"].includes(k) ? 1e8 : 1) : typeof v === "string" ? v : null;
  };
  const rank = (r: Row) =>
    (r.facts ? 100 : 0) + (r.stage === "優先調査" ? 50 : r.stage === "継続監視" ? 30 : 0) + r.tags.length;
  const list = rows
    .filter((r) => {
      if (
        tab === "資料確認あり"
          ? !r.facts
          : tab === "未取得"
            ? r.r20 != null && r.facts
            : tab === "要確認"
              ? r.review_on >= today()
              : tab !== "総合" && tab !== r.stage && !r.tags.includes(tab)
      )
        return false;
      if (stage && r.stage !== stage) return false;
      const k = business(r.sector);
      if (
        q &&
        ![r.ticker, r.name, r.sector, k.demand, k.cost, ...r.tags, JSON.stringify(r.facts)]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase())
      )
        return false;
      const n = metric(r, range);
      if (!min && !max) return true;
      if (n === null) return false;
      return (
        (!min || (typeof n === "number" ? n >= Number(min) : n.slice(0, 10) >= min)) &&
        (!max || (typeof n === "number" ? n <= Number(max) : n.slice(0, 10) <= max))
      );
    })
    .sort((a, b) => {
      const x = sort ? metric(a, sort) : rank(a),
        y = sort ? metric(b, sort) : rank(b);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (asc ? 1 : -1) * (x < y ? -1 : x > y ? 1 : 0) || a.ticker.localeCompare(b.ticker);
    });
  return (
    <>
      <section className="d-status">
        <div>
          <strong>最終成功　{jst(last?.finished)}</strong>　次回予定 {last?.next_at ? jst(last.next_at) : "未登録"}
          　{runs.some((r) => r.mode === "scheduled" && r.state === "ok") ? "定期抽出を確認" : "定期抽出未確認"} ／
          自動精読は未接続
        </div>
        {runs[0]?.state !== "ok" && <p role="alert">更新失敗　{runs[0]?.reason}</p>}
        {s && (
          <>
            <div className="d-metrics">
              {[
                ["対象", s.total],
                ["複合条件", s.priority],
                ["資料を部分確認", s.partial],
                ["確認待ち", s.waiting],
                ["期限超過", s.due],
              ].map(([t, n]) => (
                <div key={t}>
                  {t}
                  <b>{fmt(n, 0)}</b>
                </div>
              ))}
            </div>
            <details>
              <summary>
                株価 {s.price}　対象版 {s.batch}　入力の鮮度と欠損
              </summary>
              営利加速 {s.op}社（10pt以上 {s.opPass}）／ 売上加速 {s.sales}社（正 {s.salesPass}）／ 20日騰落{" "}
              {s.valid}社（10％以下 {s.pricePass}、既存値を隔離 {s.isolated}）／ 設備案件 {s.capacity}
              社。直近35日資料 {s.docs}社。財務の最新基準 {s.financial}。台帳差 {s.masterDiff}社、旧版対象外{" "}
              {s.excluded}社。
            </details>
          </>
        )}
      </section>
      <section>
        <h2>探索の通知</h2>
        {notes.slice(0, 6).map((n) => (
          <span key={n.id} className="d-note">
            <Link href={"/?ticker=" + n.ticker}>
              {n.day}　{n.kind} {n.ticker} {rows.find((r) => r.ticker === n.ticker)?.name}
            </Link>{" "}
            {n.discovery_reads?.length ? "既読" : <button onClick={() => read(n)}>既読にする</button>}
          </span>
        ))}
        {!notes.length && "保存済み通知なし"}
        {readError && "既読を保存できませんでした"}
      </section>
      <nav aria-label="探索経路">
        {tabs.map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => open(t)}>
            {t}
          </button>
        ))}
      </nav>
      {tab === "検証成績" ? (
        <Results />
      ) : (
        <>
          <div className="d-tools">
            <input
              aria-label="検索"
              placeholder="銘柄・業種・KPI・根拠"
              value={q}
              onChange={(e) => {
                search(e.target.value);
                go(0);
              }}
            />
            <select
              aria-label="段階"
              value={stage}
              onChange={(e) => {
                select(e.target.value);
                go(0);
              }}
            >
              <option value="">全段階</option>
              {[...new Set(rows.map((r) => r.stage))].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select
              aria-label="条件"
              value={range}
              onChange={(e) => {
                filter(e.target.value);
                lower("");
                upper("");
                go(0);
              }}
            >
              {columns.slice(1).map((k) => (
                <option value={k} key={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
            <input
              type={["first_seen", "review_on"].includes(range) ? "date" : "number"}
              placeholder="下限"
              aria-label="下限"
              value={min}
              onChange={(e) => {
                lower(e.target.value);
                go(0);
              }}
            />
            <input
              type={["first_seen", "review_on"].includes(range) ? "date" : "number"}
              placeholder="上限"
              aria-label="上限"
              value={max}
              onChange={(e) => {
                upper(e.target.value);
                go(0);
              }}
            />
            <select
              aria-label="先頭列"
              value={order[0]}
              onChange={(e) => {
                const next = moveColumn(order, e.target.value, order[0], "before");
                reorder(next);
                try {
                  localStorage.setItem(key, JSON.stringify(next));
                } catch {}
              }}
            >
              {columns.map((k) => (
                <option key={k} value={k}>
                  先頭列　{labels[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="d-tools">
            <b>{list.length}社</b>　見出しで並べ替え、銘柄名で企業詳細へ。各経路は精査前の手掛かりを含みます。
            <button disabled={!page} onClick={() => go(page - 1)}>
              前
            </button>
            {page + 1} / {Math.max(1, Math.ceil(list.length / 50))}
            <button disabled={(page + 1) * 50 >= list.length} onClick={() => go(page + 1)}>
              次
            </button>
          </div>
          {["高配当成長", "海外先行", "供給不足", "TOB・大口", "還元予兆"].includes(tab) && (
            <p>
              一次候補です。普通配当の内訳や3期連続増益、取引関係、実際の決議は各社の根拠欄で確認してください。
            </p>
          )}
          <div className="d-scroll">
            <table>
              <thead>
                <tr>
                  <th>企業・段階</th>
                  <th>変化と調査理由</th>
                  {order.map((k) => (
                    <th key={k}>
                      <button
                        onClick={() => {
                          by(k);
                          flip(sort === k ? !asc : false);
                          go(0);
                        }}
                      >
                        {labels[k as keyof typeof labels]}
                        {sort === k ? (asc ? " ↑" : " ↓") : ""}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.slice(page * 50, page * 50 + 50).map((r) => (
                  <Fragment key={r.ticker}>
                    <tr>
                      <td>
                        <Link href={"/?ticker=" + r.ticker}>
                          {r.ticker}　{r.name}
                        </Link>
                        <br />
                        <button
                          aria-expanded={focus === r.ticker}
                          onClick={() => show(focus === r.ticker ? "" : r.ticker)}
                        >
                          {focus === r.ticker ? "閉じる" : "根拠"}　{r.stage}
                        </button>
                      </td>
                      <td>
                        {r.facts?.[0]?.change ?? (r.tags.join("・") || "資料確認待ち")}
                        <small>
                          {r.facts ? "部分確認" : "未精読"}　{r.review_on < today() ? "期限超過" : ""}
                        </small>
                      </td>
                      {order.map((k) => {
                        const v = metric(r, k);
                        return (
                          <td key={k}>
                            {typeof v === "string" ? (k === "first_seen" ? jst(v).split(" ")[0] : v) : fmt(v)}
                          </td>
                        );
                      })}
                    </tr>
                    {focus === r.ticker && (
                      <tr>
                        <td colSpan={order.length + 2}>
                          <div className="d-info">
                            <DiscoveryDetail expanded ticker={r.ticker} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {!list.length && (
            <p>保存済みの範囲で一致する行がありません。未取得や算定不能の値は範囲検索から外れます。</p>
          )}
        </>
      )}
    </>
  );
}
