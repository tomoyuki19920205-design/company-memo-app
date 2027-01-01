import test from "node:test";
import assert from "node:assert/strict";
import { historyCases, latestSeries, diagnostics } from "../lib/discovery/profile";
import { parseSeries, signals, collect } from "../lib/discovery/reader";
import type { Input } from "../lib/discovery/research";

test("一次統計の改定・異常値・基準日・単位", () => {
  const raw = "observation_date,DEXJPUS\n2026-12-28,150\n2026-12-29,153\n2026-12-30,.";
  const points = parseSeries(raw, "DEXJPUS", "2026-12-31").map((p) => ({ ...p, observed: "2026-12-30" }));
  const amended = latestSeries([...points, { ...points[1], observed: "2026-12-31", value: 156 }]);
  assert.equal(amended?.value, 156);
  assert.ok(Math.abs(amended!.change! - 4) < 1e-6);
  assert.throws(() => parseSeries(raw, "WPU102502", "2026-12-31"));
  assert.throws(() => parseSeries(raw, "DEXJPUS", "2026-12-28"));
  assert.throws(() => parseSeries(raw, "DEXJPUS", "2027-04-01"));
  assert.throws(() => parseSeries(raw.replace("153", "250"), "DEXJPUS", "2026-12-31"));
});
test("質問と撤回の同時検出・不正なURL・件数上限", async () => {
  const tags = signals("質問　増産の延期はありませんか。");
  assert.ok(tags.includes("質疑") && tags.includes("要反証") && tags.includes("能力・供給"));
  const docs = Array.from({ length: 5 }, (_, i) => ({
    document_id: String(i),
    revision: "a",
    url: "https://example.com/1.pdf",
    title: "",
    ticker: "4369",
    published: "2026-12-01",
  }));
  const result = await collect({ docs, macro: false });
  assert.equal(result.docs.length, 3);
  assert.ok(result.docs.every((d) => "issue" in d));
});
test("年次試算の境界・非連続期間・単位基準・信用残", () => {
  const b = {
    price: 800,
    per: 8,
    sector: "化学",
    price_as_of: "2026-12-30",
    universe_date: "2026-12-31",
  } as Input;
  const eps = { id: "a", source: "jquants", date: "2026-12-01", value: 100, old: 90, split: false };
  const a = {
    period: "2027-03-31",
    asOf: eps.date,
    entries: {
      eps,
      sales: { ...eps, value: 100e8 },
      operating_profit: { ...eps, value: 10e8, old: 9e8 },
      net_income: { ...eps, value: 8e8 },
    },
    count: 11,
    quartiles: [7, 8, 9],
  };
  const p = {
    history: [0, 1, 2, 3].map((i) => ({
      period: String(2026 - i) + "-03-31",
      source: "jquants",
      sales: 10000 / 1.2 ** i,
      op: 1000 / 1.2 ** i,
    })),
    perShare: { date: eps.date, period: a.period, eps: 100, dividend: 20, bps: 800, source: "jquants" },
  };
  const cs = historyCases(b, a, p);
  assert.ok(Math.abs(cs![1].peg!.peg - 0.4) < 1e-6);
  assert.equal(cs![1].growth10, true);
  assert.equal(historyCases(b, a, { ...p, perShare: { ...p.perShare, eps: 50 } }), null);
  p.history[1].period = "2025-09-30";
  assert.equal(historyCases(b, a, p), null);
  assert.equal(diagnostics(b, p, []).axes[6][1], null);
});
