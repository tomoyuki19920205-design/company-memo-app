import { cumulativeShareBasisFactor, getVerifiedShareBasisActions } from "../per-share-adjustment";
import type { CorporateActionRecord } from "@/types/market-data";

export const rule = {
  version: "cv1",
  weights: [25, 20, 15, 15, 10, 10, 5],
  profit: 0.01,
  capital: 0.001,
  bands: [0.3, 0.5, 0.8, 1, 1.5, 2],
  cost: 0.002,
  slots: 20,
  weight: 0.05,
  hold: 120,
  windows: [5, 20, 60, 120, 250],
};
export const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
export function split(from: string, to: string, raw: number, last: number, actions: CorporateActionRecord[]) {
  const list = actions.filter((a) => a.date > from && a.date <= to && a.adj_factor !== 1);
  const safe = getVerifiedShareBasisActions([], list);
  if (
    safe.length !== list.length ||
    new Set(list.map((a) => a.date)).size !== list.length ||
    raw <= 0 ||
    last <= 0
  )
    return null;
  const factor = cumulativeShareBasisFactor(from, to, safe);
  return {
    factor,
    pct: (last / (raw * factor) - 1) * 100,
    perShare: (n: number) => n * factor,
    shares: (n: number) => n / factor,
  };
}
export function multiple(price: number, eps: number[]) {
  if (!(price > 0) || eps.length !== 4 || eps.some((e) => !finite(e) || e <= 0.01)) return null;
  const g = 100 * (Math.cbrt(eps[3] / eps[0]) - 1);
  if (g <= 0.1) return null;
  const peg = price / eps[0] / g,
    band = rule.bands.filter((b) => peg + 1e-10 >= b).length;
  return {
    g,
    peg,
    per: price / eps[0],
    per1: price / eps[1],
    band: ["特殊要因点検", "優先", "割安寄り", "比較的割安", "中立", "割高警戒", "持続性点検"][band],
  };
}
export function highDividend(
  price: number,
  ordinary: number | null,
  op: number[],
  eps: number[] = [],
  cash: number[] = [],
  paid: number[] = [],
) {
  const grows = (a: number[]) =>
    a.length === 4 && a.every((n, i) => finite(n) && n > 0 && (!i || n / a[i - 1] >= 1.1 - 1e-10));
  const yieldOK = price > 0 && finite(ordinary) && ordinary / price >= 0.05;
  return {
    primary: yieldOK,
    pass: yieldOK && grows(op),
    recovery: op[0] <= 0 && op.some((n) => n > 0),
    epsOK: grows(eps),
    payoutOK: eps[0] > 0 && finite(ordinary) ? ordinary / eps[0] <= 0.6 : null,
    covered:
      cash.length === 3 && paid.length === 3 && [...cash, ...paid].every(finite) ? sum(cash) >= sum(paid) : null,
  };
}
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
export function value(
  price: number,
  start: number,
  end: number,
  exit: number,
  ordinary: number | null,
  special: number | null,
) {
  if (![price, start, end, exit].every((n) => finite(n) && n > 0)) return null;
  const target = end * exit;
  return {
    target,
    pricePct: 100 * (target / price - 1),
    totalPct: finite(ordinary) && finite(special) ? 100 * ((target + ordinary + special) / price - 1) : null,
    required: [1, 2].map((k) => ({
      k,
      eps: (k * price) / exit,
      growth: 100 * (Math.cbrt((k * price) / (exit * start)) - 1),
    })),
  };
}
export function dividend(price: number, eps: number, basis: number, payout: number, doe: number, floor = 0) {
  const ordinary = Math.max(eps * payout, basis * doe, floor);
  return { ordinary, yield: price > 0 ? (100 * ordinary) / price : null, opDelta: 0 };
}
export function costs(items: { amount: number; change: number; months: number; pass: number; hedge: number }[]) {
  if (
    items.some(
      (i) =>
        ![i.amount, i.change, i.months, i.pass, i.hedge].every(finite) ||
        i.amount < 0 ||
        i.months < 0 ||
        i.months > 12 ||
        [i.pass, i.hedge].some((n) => n < 0 || n > 1),
    )
  )
    return null;
  return sum(items.map((i) => (-i.amount * i.change * (1 - i.pass) * (1 - i.hedge) * i.months) / 12));
}
type Impact = { group: string; period: string; op: number | null; net: number | null; important?: boolean };
export function minor(events: Impact[], bases: number[], cap: number, complete: boolean) {
  if (!complete || !events.length || bases.length < 3 || !bases.every((n) => finite(n) && n > 0) || !(cap > 0))
    return false;
  const buckets = new Map<string, Map<string, number>>();
  for (const e of events) {
    if (!e.group || e.important || !finite(e.op) || !finite(e.net)) return false;
    for (const k of ["op", "net"] as const) {
      const n = e[k]!,
        key = [e.period, k, Math.sign(n)].join(":");
      const group = buckets.get(key) ?? new Map<string, number>();
      group.set(e.group, Math.max(Math.abs(n), group.get(e.group) ?? 0));
      buckets.set(key, group);
      if (sum([...group.values()]) >= (k === "op" ? Math.min(...bases) * rule.profit : cap * rule.capital))
        return false;
    }
  }
  return true;
}
export const capacity = (a: {
  units: number;
  use: number;
  good: number;
  sell: number;
  demand: number;
  replace: number;
  margin: number;
  fixed: number;
  startup: number;
  depreciation: number;
}) =>
  (Math.min(a.units * a.use * a.good * a.sell, a.demand) - a.replace) * a.margin -
  a.fixed -
  a.startup -
  a.depreciation;
export function score(ratings: (number | null)[]) {
  let points = 0,
    possible = 0;
  rule.weights.forEach((w, i) => {
    const v = ratings[i];
    if (finite(v) && Number.isInteger(v) && v >= 0 && v <= 4) {
      points += (v * w) / 4;
      possible += w;
    }
  });
  return { points, possible, max: points + 100 - possible };
}
export function distribution(values: number[]) {
  const v = values.filter(finite).sort((a, b) => a - b);
  const q = (p: number) => {
    const t = (v.length - 1) * p,
      i = Math.floor(t);
    return v.length ? v[i] + (t - i) * (v[Math.ceil(t)] - v[i]) : null;
  };
  return {
    n: v.length,
    low: q(0.25),
    median: q(0.5),
    high: q(0.75),
    mean: v.length ? sum(v) / v.length : null,
    win: v.length ? v.filter((n) => n > 0).length / v.length : null,
    trim: v.length ? sum(v.slice(0, Math.ceil(v.length * 0.95))) / Math.ceil(v.length * 0.95) : null,
  };
}
type Segment = { q: number; price: number; variable: number; fixed: number; fx: number };
export type Year = {
  end: string;
  segments: Segment[];
  elimination: number;
  opAdjust: number;
  nonOp: number;
  interest: number;
  special: number;
  tax: number;
  minority: number;
  shares: number;
  ordinary: number;
  ocf: number;
  capex: number;
  scope: string;
  effects: { id: string; amount: number; included: number | null }[];
};
export function project(y: Year) {
  const numeric = [
    y.elimination,
    y.opAdjust,
    y.nonOp,
    y.interest,
    y.special,
    y.tax,
    y.minority,
    y.shares,
    y.ordinary,
    y.ocf,
    y.capex,
  ];
  if (
    !y.segments.length ||
    !numeric.every(finite) ||
    !(y.shares > 0) ||
    y.tax < 0 ||
    y.tax > 1 ||
    !y.scope ||
    y.segments.some((s) => ![s.q, s.price, s.variable, s.fixed, s.fx].every(finite) || s.fx <= 0 || s.q < 0)
  )
    return null;
  const effects = new Map<string, number>(),
    unknown: string[] = [];
  for (const e of y.effects) {
    if (!e.id || !finite(e.amount)) return null;
    if (!finite(e.included)) {
      unknown.push(e.id);
      continue;
    }
    const delta = e.amount - e.included;
    if (effects.has(e.id) && effects.get(e.id) !== delta) return null;
    effects.set(e.id, delta);
  }
  if (unknown.some((k) => effects.has(k))) return null;
  const sales = sum(y.segments.map((s) => s.q * s.price * s.fx)) - y.elimination;
  const op =
    sum(y.segments.map((s) => (s.q * (s.price - s.variable) - s.fixed) * s.fx)) +
    y.opAdjust +
    sum([...effects.values()]);
  const normal = (op + y.nonOp - y.interest) * (1 - y.tax) - y.minority,
    net = normal + y.special * (1 - y.tax);
  return {
    end: y.end,
    sales,
    op,
    margin: sales > 0 ? op / sales : null,
    net,
    eps: net / y.shares,
    normal: normal / y.shares,
    ordinary: y.ordinary,
    ocf: y.ocf,
    capex: y.capex,
    fcf: y.ocf - y.capex,
    unknown,
  };
}
export function scenario(
  price: number,
  years: Year[],
  exit: number,
  received: number | null,
  special: number | null,
) {
  if (
    years.length !== 4 ||
    years.some(
      (y, i) =>
        y.scope !== years[0].scope ||
        !/^\d{4}-(0[1-9]|1[012])$/.test(y.end) ||
        y.end.slice(4) !== years[0].end.slice(4) ||
        Number(y.end.slice(0, 4)) !== Number(years[0].end.slice(0, 4)) + i,
    )
  )
    return null;
  const projected = years.map(project);
  if (projected.some((y) => !y)) return null;
  const eps = projected.map((y) => y!.normal);
  return {
    projected,
    multiple: multiple(price, eps),
    value: value(price, eps[0], eps[3], exit, received, special),
    income: highDividend(
      price,
      years[0].ordinary,
      projected.map((y) => y!.op),
      eps,
      projected.slice(1).map((y) => y!.fcf),
      years.slice(1).map((y) => y.ordinary * y.shares),
    ),
  };
}
