import { bridge, type Basis } from "./bridge";
import { distribution, finite, multiple, value, score } from "./math";
import type { Input } from "./research";

type Annual = { period: string; source: string; sales: number | null; op: number | null };
type Segment = {
  period: string;
  quarter: string;
  name: string;
  key: string;
  profit: number | null;
  sales: number | null;
  basis: string;
  scope: string;
  currency: string;
  source: string;
  seq: number;
};
type Credit = { date: string; published: string; shares: number | null; yen: number | null };
type Order = {
  doc_id: string;
  period: string;
  segment_name: string;
  orders_received: number | null;
  order_backlog: number | null;
  source_unit: string;
};
export type Profile = {
  history?: Annual[] | null;
  segments?: Segment[] | null;
  credit?: Credit[] | null;
  orders?: Order[] | null;
  perShare?: {
    period: string;
    date: string;
    eps: number | null;
    dividend: number | null;
    bps: number | null;
    source: string;
  } | null;
};
export type Research = {
  ticker: string;
  profile: Profile;
  captured: string;
  coverage: { all?: number; parsed?: number; failed?: number };
  evidence: {
    url: string;
    published: string;
    title: string;
    state: string;
    report: {
      url: string;
      total: number;
      digest: string;
      pages: { page: number; topics: string[]; unclear: boolean }[];
      sales: { period: string; page: number; ratio: number | null }[];
    };
  }[];
};
export type Series = {
  symbol: string;
  day: string;
  observed: string;
  unit: string;
  source: string;
  value: number;
};
export function historyCases(b: Input, a: Basis | undefined, p?: Profile) {
  const test = bridge(b, a),
    s = p?.perShare,
    h = p?.history?.slice(0, 5);
  if (
    !test?.cases.length ||
    !a?.period ||
    !h ||
    h.length < 4 ||
    !s ||
    s.eps !== test.eps ||
    s.period !== a.period ||
    s.date !== a.entries?.eps?.date ||
    s.date > b.price_as_of ||
    a.period < b.price_as_of
  )
    return null;
  const periods = [a.period, ...h.map((r) => r.period)];
  if (
    h.some(
      (r, i) =>
        r.source !== h[0].source ||
        !finite(r.sales) ||
        !finite(r.op) ||
        r.sales <= 0 ||
        r.period.slice(5, 7) !== periods[i].slice(5, 7) ||
        Number(r.period.slice(0, 4)) + 1 !== Number(periods[i].slice(0, 4)),
    )
  )
    return null;
  const growth = h.slice(0, -1).map((r, i) => r.sales! / h[i + 1].sales! - 1);
  const margins = h.map((r) => r.op! / r.sales!);
  if (growth.some((g) => Math.abs(g) > 0.5) || margins.some((m) => Math.abs(m) > 1)) return null;
  const rates = distribution(growth),
    levels = distribution(margins),
    f = test.cases[1].years[0];
  const normal = (f.sales * levels.median! * f.eps) / f.op;
  if (normal <= 0.01) return null;
  return test.cases.map(({ name, exit }, i) => {
    const rate = [rates.low!, rates.median!, rates.high!][i],
      margin = [levels.low!, levels.median!, levels.high!][i];
    const years = [0, 1, 2, 3].map((k) => {
      const sales = f.sales * (1 + rate) ** k,
        op = sales * (levels.median! + ((margin - levels.median!) * k) / 3);
      return {
        end: String(Number(a.period!.slice(0, 4)) + k) + a.period!.slice(4, 7),
        sales,
        op,
        net: (op * f.net) / f.op,
        eps: (op * f.eps) / f.op,
      };
    });
    return {
      name,
      exit,
      rate,
      margin,
      years,
      peg: multiple(
        b.price!,
        years.map((y) => y.eps),
      ),
      valuation: value(b.price!, normal, years[3].eps, exit, null, null),
      growth10: years.every((y, k) => !k || y.op >= 1.1 * years[k - 1].op),
    };
  });
}
export function diagnostics(b: Input, p: Profile, peers: number[]) {
  const dist = distribution(peers.filter((v) => finite(v) && v > 0)),
    cases = historyCases(b, b.basis, p);
  const weak = cases?.[0].valuation?.pricePct;
  const [latest, prior] = p.credit ?? [];
  const credit =
    finite(latest?.shares) &&
    finite(prior?.shares) &&
    prior.shares > 0 &&
    latest.date > prior.date &&
    latest.published <= b.universe_date
      ? latest.shares / prior.shares - 1
      : null;
  const op =
    finite(b.op) && finite(b.sales) ? (b.op >= 10 && b.sales > 0 ? 3 : b.op < 0 && b.sales < 0 ? 1 : 2) : null;
  const per =
    dist.n >= 10 && finite(b.per) && b.per > 0 ? (b.per < dist.low! ? 3 : b.per > dist.high! ? 1 : 2) : null;
  const ref = b.facts?.find(
    (f) => f.sources.length && /実行済|稼働済|正式決定|正式決議/.test(f.level) && !/未|取消|撤回/.test(f.level),
  );
  const adv = b.facts?.find(
    (f) =>
      f.axis === "競争優位性" &&
      f.level === "比較確認" &&
      new Set(f.sources.map((s) => new URL(s.url).hostname)).size > 1,
  );
  const axes: [string, number | null, string][] = [
    ["業績変化", op, "営業利益加速10ptと売上加速の符号"],
    [
      "織り込み不足",
      op === 3 && finite(b.r20) ? (b.r20 <= 10 ? 3 : 1) : null,
      "加速時の20日騰落率10%を目安とした代理指標",
    ],
    ["割安性", per, "同業10社以上の正の予想PER四分位"],
    ["カタリスト", ref ? 3 : null, ref?.change ?? "決定・実行を裏付ける原典が必要"],
    ["競争優位性", adv ? 3 : null, adv?.change ?? "独立した比較資料が必要"],
    [
      "下値耐性",
      finite(weak) ? (weak >= 0 ? 3 : weak >= -30 ? 2 : 1) : null,
      "弱気試算での下落率0%、30%を境界に比較",
    ],
    [
      "需給",
      finite(credit) ? (credit < -0.05 ? 3 : credit > 0.05 ? 1 : 2) : null,
      "直近2観測の信用買残増減±5%（分割・回転要確認）",
    ],
  ];
  return { axes, points: score(axes.map((a) => a[1])) };
}
export function latestSeries(points: Series[]) {
  const unique = Array.from(new Set(points.map((x) => x.day)))
    .sort()
    .reverse()
    .map((day) => points.filter((p) => p.day === day).sort((a, b) => b.observed.localeCompare(a.observed))[0]);
  const [last, prev] = unique;
  if (!last) return null;
  const year = unique.find((p) => p.day === String(Number(last.day.slice(0, 4)) - 1) + last.day.slice(4));
  return {
    ...last,
    change: prev ? (last.value / prev.value - 1) * 100 : null,
    yoy: year ? (last.value / year.value - 1) * 100 : null,
  };
}
