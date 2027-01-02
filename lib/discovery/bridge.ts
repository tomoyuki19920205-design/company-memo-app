import { finite, value } from "./math";
import type { Input } from "./research";

type Revision = {
  date: string;
  id: string;
  value: number | null;
  old: number | null;
  source: string;
  split: boolean;
};
export type Basis = {
  period: string | null;
  asOf: string;
  entries: Partial<Record<"eps" | "sales" | "operating_profit" | "net_income", Revision>> | null;
  quartiles: number[] | null;
  count: number | null;
};

// Price-only diagnostics. A company forecast is not evidence of normalized earnings.
export function bridge(b: Input, a?: Basis) {
  const e = a?.entries,
    price = b.price,
    eps = e?.eps?.value,
    per = b.per;
  if (
    !a?.period ||
    !e ||
    !finite(price) ||
    !finite(eps) ||
    eps <= 0.01 ||
    !finite(per) ||
    per <= 0 ||
    Math.abs(eps * per - price) > 0.05 ||
    a.quartiles?.length !== 3 ||
    !a.count ||
    a.count < 10 ||
    a.quartiles.some((p, i, v) => !finite(p) || p <= 0 || (i > 0 && p < v[i - 1])) ||
    !e.eps || e.eps.split || !e.eps.date || !e.eps.id ||
    (b.price_as_of && e.eps.date > b.price_as_of) ||
    (b.price_as_of && a.period < b.price_as_of)
  )
    return null;
  const [low, median, high] = a.quartiles;
  const required = value(price, eps, eps, median, null, null)?.required;
  const rev = e.operating_profit,
    op = rev?.value,
    old = rev?.old,
    net = e.net_income?.value,
    sales = e.sales?.value;
  if (
    !rev ||
    rev.split ||
    !finite(old) ||
    !finite(op) ||
    !finite(net) ||
    !finite(sales) ||
    Math.min(old, op, net, sales) <= 0 ||
    [e.net_income, e.sales, e.eps].some((x) => x?.id !== rev.id || x?.date !== rev.date || x?.split) ||
    /銀行|保険|証券|その他金融/.test(b.sector)
  )
    return { required, median, eps, cases: [] };
  const step = Math.abs(op - old);
  if (!step || step >= op) return { required, median, eps, cases: [] };
  const cases = [low, median, high].map((exit, i) => {
    const years = [0, 1, 2, 3].map((k) => {
      const operating = op + ((i - 1) * step * k) / 3;
      return {
        end: String(Number(a.period!.slice(0, 4)) + k) + a.period!.slice(4, 7),
        sales: sales / 1e8,
        op: operating / 1e8,
        margin: (operating / sales) * 100,
        net: (net * operating) / op / 1e8,
        eps: (eps * operating) / op,
      };
    });
    return {
      name: ["弱気", "基本", "強気"][i],
      years,
      exit,
      price: value(price, eps, years[3].eps, exit, null, null),
    };
  });
  return { required, median, eps, cases };
}
