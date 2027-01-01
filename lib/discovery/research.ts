import { distribution, finite, score, scenario, type Year } from "./math";
export type Source = { url: string; date: string; title: string; at: string; speaker: string };
export type Fact = {
  ticker: string;
  key: string;
  axis: string;
  level: string;
  before: string;
  change: string;
  path: string;
  risk: string;
  next: string;
  scope: string;
  review: string;
  sources: Source[];
};
export type Input = {
  basis?: import("./bridge").Basis;
  name: string;
  sector: string;
  market: string;
  price: number | null;
  cap: number | null;
  turnover: number | null;
  yield: number | null;
  op: number | null;
  sales: number | null;
  per: number | null;
  growth: number | null;
  r20: number | null;
  raw20: number | null;
  base: number | null;
  factor: number;
  price_as_of: string;
  forecast_as_of: string;
  financial_as_of: string;
  universe_date: string;
  keys: string[] | null;
  facts: Fact[] | null;
  docs: { id: string; title: string; url: string; published: string; kind: string; seen: string }[] | null;
  orders: { metric: string; date: string; unit: string; value: number; period: string }[] | null;
  changes: { doc: string; class: string; pct: number; prev: number; filed: string; seen: string }[] | null;
  plans?: { name: string; years: Year[]; exit: number; received: number | null; special: number | null }[];
};
export type Version = {
  ticker: string;
  body: Input;
  stage: string;
  tags: string[];
  audit: string;
  review_on: string;
  frozen: string;
  first_seen: string;
  position: number;
  id: number;
};
export function safe(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      u.hostname.includes(".") &&
      !/^(localhost|\d+\.)/.test(u.hostname) &&
      !u.hostname.endsWith(".local")
      ? u.href
      : null;
  } catch {
    return null;
  }
}
export function validate(f: Fact, today: string) {
  return (
    /^[0-9A-Z]{4}$/.test(f.ticker) &&
    f.key?.length <= 64 &&
    [f.key, f.axis, f.level, f.before, f.path, f.change, f.risk, f.next, f.scope].every(
      (x) => typeof x === "string" && x.trim().length > 0 && x.length < 600,
    ) &&
    Array.isArray(f.sources) &&
    f.sources.length > 0 &&
    f.sources.every(
      (s) =>
        safe(s.url) &&
        s.at &&
        s.speaker &&
        s.title &&
        /^\d{4}-\d\d-\d\d$/.test(s.date) &&
        s.date <= today &&
        finite(Date.parse(s.date)),
    )
  );
}
export const sectors = [
  [/半導体|電子|電気機器/, "電子部材", "採用数×搭載量×単価", "歩留まり・外注費", "顧客在庫増"],
  [/化学|鉄鋼|非鉄|石油/, "素材", "数量×実現単価", "原料価格・在庫月数", "転嫁の遅れ"],
  [/建設|機械|造船/, "受注生産", "受注残×検収率", "工数・鋼材", "検収延期"],
  [/小売|外食|ホテル/, "店舗", "既存店客数×客単価", "仕入・時給", "客数減"],
  [/情報|通信|サービス/, "サービス", "契約数×継続率×単価", "獲得費・人時", "解約率上昇"],
  [/銀行|証券|保険/, "金融", "残高×利ざや", "調達費・信用費用", "資本不足"],
  [/医薬/, "医薬", "処方量×実勢価格", "開発費", "特許満了・承認延期"],
  [/運輸|海運|空運/, "輸送", "稼働量×運賃", "燃料・人件費", "輸送能力の余剰"],
  [/不動産/, "不動産", "面積×稼働率×賃料", "金利・修繕", "空室増"],
] as const;
export function business(sector: string) {
  const row = sectors.find(([re]) => re.test(sector));
  return row
    ? { group: row[1], demand: row[2], cost: row[3], risk: row[4] }
    : {
        group: sector,
        demand: "製品別数量・実現単価を特定",
        cost: "固定費と変動費の内訳",
        risk: "数量減・固定費増",
      };
}
export function hypothesis(v: Version) {
  const b = v.body,
    profile = business(b.sector),
    f = b.facts?.[0];
  const acceleration = v.tags.includes("業績急変");
  const text =
    f?.change ??
    (acceleration
      ? "単独四半期の営業利益と売上の前年同期比がともに加速。"
      : (b.docs?.[0]?.title ??
        (b.changes?.length
          ? "大口保有の開示を検出"
          : b.keys?.length
            ? "登録済み案件を再点検"
            : "原資料との照合待ち")));
  const plans = b.price
    ? b.plans?.map((p) => ({ name: p.name, result: scenario(b.price!, p.years, p.exit, p.received, p.special) }))
    : undefined;
  return {
    text,
    profile,
    plans,
    reason:
      v.stage === "見送り"
        ? "調整後20日騰落率が10％超。複合条件のみ見送り"
        : v.stage === "優先調査"
          ? "営利加速10pt以上・売上加速プラス・調整後20日10％以下・1年内の設備案件"
          : "一次抽出。精読状況は案件ごとに確認",
    next: f?.next ?? (b.docs?.length ? "開示本文と前回の質疑を照合" : profile.demand + "を次の決算で確認"),
  };
}
export function challenge(v: Version, peers: number[] = []) {
  const b = v.body,
    p = distribution(peers),
    f = b.facts?.[0];
  const op =
    finite(b.op) && finite(b.sales) ? (b.op >= 10 && b.sales > 0 ? 3 : b.op < 0 && b.sales < 0 ? 1 : 2) : null;
  const valuation =
    p.n >= 5 && p.low && p.high && b.per && b.per > 0 ? (b.per < p.low ? 3 : b.per > p.high ? 1 : 2) : null;
  return {
    score: score([op, null, valuation, null, null, null, null]),
    peers: p,
    reason: [
      op !== null ? "営業利益・売上の前年同期比の加速度" : null,
      valuation !== null ? "同業予想PERの四分位との比較（参考）" : null,
    ].filter(Boolean),
    risk:
      f?.risk ??
      (v.tags.includes("業績急変")
        ? "前年の反動・一時益・連結範囲の変更を除くと加速が消える可能性"
        : business(b.sector).risk + "を点検"),
    stop: f?.next ?? "次回決算で単独四半期の増益と粗利を再確認",
  };
}
type Reading = {
  id: string;
  at: string;
  received: string;
  page: string;
  pages: string[];
  topic: string;
  old: string;
  now: string;
  speaker: string;
  level: string;
  negative?: boolean;
  conditional?: boolean;
  omitted?: boolean;
  action?: string;
};
export function compare(readings: Reading[], cutoff: string) {
  const out: Reading[] = [],
    seen = new Set<string>(),
    previous = new Map<string, string>();
  for (const r of [...readings].sort((a, b) => a.at.localeCompare(b.at))) {
    if (
      Date.parse(r.at) > Date.parse(cutoff) ||
      Date.parse(r.received) > Date.parse(cutoff) ||
      ![r.at, r.received, cutoff].every((t) => finite(Date.parse(t))) ||
      !r.pages.includes(r.page)
    )
      continue;
    const norm = r.now.normalize("NFKC").replace(/\s/g, "");
    const key = [r.id, r.topic, r.speaker, norm].join("|");
    if (seen.has(key) || previous.get(r.topic) === norm) continue;
    seen.add(key);
    const level =
      r.speaker === "質問者"
        ? "外部要請"
        : r.negative
          ? "否定"
          : r.omitted
            ? "削除要確認"
            : r.conditional
              ? "条件付き"
              : r.level === "実行" && !r.action
                ? "手掛かり"
                : r.level;
    out.push({ ...r, level });
    if (!["外部要請", "削除要確認"].includes(level)) previous.set(r.topic, norm);
  }
  return out;
}
type Link = {
  ticker: string;
  product: string;
  unit: string;
  role: "供給" | "利用" | "転嫁";
  exposure: number | null;
  op: number;
  pass: number | null;
  source: string;
  lag: number;
};
export function shock(links: Link[], event: { product: string; unit: string; change: number; source: string }) {
  return links
    .filter((l) => l.product === event.product)
    .map((l) => {
      const verified = l.unit === event.unit && safe(l.source) && safe(event.source) && l.source !== event.source;
      const delta =
        verified && finite(l.exposure) && finite(l.pass) && l.pass >= 0 && l.pass <= 1
          ? event.change * l.exposure * (l.role === "供給" ? 1 : -1) * (1 - l.pass)
          : null;
      return {
        ...l,
        delta,
        pct: delta !== null && l.op > 0.01 ? (delta / l.op) * 100 : null,
        breakEven: delta === null ? null : l.op + delta,
        verified: !!verified,
      };
    });
}
