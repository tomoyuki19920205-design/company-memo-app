import { finite, rule, distribution } from "./math";
export type Bar = {
  open: number | null;
  close: number | null;
  factor: number;
  dividend?: number;
  totalReturn?: boolean;
  halt?: boolean;
  cashout?: number;
};
export type Picked = {
  ticker: string;
  day: string;
  rank: number;
  group: string;
  sector?: string;
  control?: string;
};
export type Tape = { days: string[]; bars: Record<string, Record<string, Bar>> };
const usable = (n: unknown): n is number => finite(n) && n > 0;
export function outcome(t: Tape, p: Picked, horizon: number, lag = 0, dividends = false) {
  const i = t.days.findIndex((d) => d > p.day);
  if (i < 0 || i + lag + horizon > t.days.length) return { status: "未成熟" };
  const days = t.days.slice(i + lag, i + lag + horizon),
    series = t.bars[p.ticker],
    first = series?.[days[0]];
  if (!first || first.halt || !usable(first.open)) return { status: "未約定" };
  let shares = 1,
    cash = 0,
    last = 0;
  for (const [k, day] of days.entries()) {
    const b = series[day];
    if (!b || !usable(b.factor) || b.totalReturn || (dividends && !finite(b.dividend)))
      return { status: "権利・価格未確認" };
    if (k) {
      shares /= b.factor;
      if (dividends) cash += shares * b.dividend!;
    }
    if (usable(b.cashout)) {
      last = b.cashout;
      break;
    }
    if (k === horizon - 1 && (b.halt || !usable(b.close))) return { status: "終了価格なし" };
    last = b.close ?? 0;
  }
  return {
    status: "確定",
    start: days[0],
    end: days[days.length - 1],
    net: (last * shares + cash) / first.open - 1 - rule.cost,
  };
}
export function portfolio(t: Tape, picks: Picked[]) {
  let cash = 100,
    nav = 100,
    peak = 100,
    dd = 0,
    traded = 0;
  const held = new Map<string, { qty: number; end: number }>(),
    missed: { ticker: string; reason: string; day: string }[] = [],
    curve: number[] = [];
  for (const [i, day] of t.days.entries()) {
    for (const [ticker, h] of held) {
      const b = t.bars[ticker]?.[day];
      if (!b || !usable(b.factor) || !finite(b.dividend) || b.totalReturn)
        return { status: "権利確認待ち", day, ticker, curve, missed };
      h.qty /= b.factor;
      cash += h.qty * b.dividend;
      if (usable(b.cashout)) {
        cash += h.qty * b.cashout * (1 - rule.cost / 2);
        traded += h.qty * b.cashout;
        held.delete(ticker);
      }
    }
    const orders = picks
      .filter((p) => p.day < day && (!i || p.day >= t.days[i - 1]))
      .sort((a, b) => a.rank - b.rank || a.ticker.localeCompare(b.ticker));
    for (const p of orders) {
      const b = t.bars[p.ticker]?.[day],
        budget = nav * rule.weight;
      const reason = held.has(p.ticker)
        ? "重複"
        : held.size >= rule.slots
          ? "上限"
          : cash < budget
            ? "余力不足"
            : !b || b.halt || b.totalReturn || usable(b.cashout) || !usable(b.open)
              ? "未約定"
              : null;
      if (reason) {
        missed.push({ ticker: p.ticker, day, reason });
        continue;
      }
      cash -= budget;
      traded += budget;
      held.set(p.ticker, { qty: budget / (1 + rule.cost / 2) / b.open!, end: i + rule.hold - 1 });
    }
    let value = 0;
    for (const [ticker, h] of held) {
      const b = t.bars[ticker][day];
      if (!usable(b.close)) return { status: "時価未確認", day, ticker, curve, missed };
      const v = h.qty * b.close;
      if (h.end <= i && !b.halt) {
        cash += v * (1 - rule.cost / 2);
        traded += v;
        held.delete(ticker);
      } else {
        if (h.end === i) missed.push({ ticker, day, reason: "売却停止" });
        value += v;
      }
    }
    nav = value + cash;
    peak = Math.max(peak, nav);
    dd = Math.min(dd, nav / peak - 1);
    curve.push(nav);
  }
  return { status: held.size ? "保有中" : "確定", cash, nav, dd, traded, missed, curve };
}
export function evaluate(t: Tape, picks: Picked[]) {
  const rows = picks.flatMap((p) =>
    rule.windows.flatMap((h) =>
      [0, 1].map((lag) => {
        const comparison = (dividends: boolean) => {
          const r = outcome(t, p, h, lag, dividends);
          const excess = (ticker?: string) => {
            if (!ticker || ticker === p.ticker || !finite(r.net)) return null;
            const benchmark = outcome(t, { ...p, ticker }, h, lag, dividends);
            return finite(benchmark.net) ? r.net - benchmark.net : null;
          };
          return { ...r, excess: excess("TOPIX"), controlExcess: excess(p.control), sectorExcess: excess(p.sector) };
        };
        return { ...p, h, lag, ...comparison(false), withDividends: comparison(true) };
      }),
    ),
  );
  const groups = [...new Set(picks.map((p) => p.group))].map((group) => {
    const a = rows.filter((r) => r.group === group && r.h === rule.hold && !r.lag);
    return {
      group,
      returns: distribution(a.map((r) => r.net).filter(finite)),
      excess: distribution(a.map((r) => r.excess).filter(finite)),
      withDividends: distribution(a.map((r) => r.withDividends.net).filter(finite)),
      excessWithDividends: distribution(a.map((r) => r.withDividends.excess).filter(finite)),
      controlExcess: distribution(a.map((r) => r.controlExcess).filter(finite)),
      sectorExcess: distribution(a.map((r) => r.sectorExcess).filter(finite)),
    };
  });
  return {
    rows,
    groups,
    account: portfolio(
      t,
      picks.filter((p) => p.group === "優先調査"),
    ),
  };
}
