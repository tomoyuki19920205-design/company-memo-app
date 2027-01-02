import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { bridge } from "../lib/discovery/bridge";

test("会社予想の同一開示・株式基準・3年感応度", () => {
  const body = { price: 1000, per: 10, sector: "化学" } as Version["body"];
  const rev = { date: "2026-12-01", id: "report", source: "filing", value: 100, old: 80, split: false };
  const a = {
    period: "2027-03-31",
    asOf: rev.date,
    count: 20,
    quartiles: [8, 10, 12],
    entries: { eps: rev, net_income: rev, operating_profit: rev, sales: rev },
  };
  assert.equal(bridge(body, a)?.cases[0].years[3].eps, 80);
  assert.equal(bridge(body, a)?.required?.[0].growth, 0);
  assert.equal(bridge({ ...body, price: 3000 }, a), null);
  assert.equal(bridge({ ...body, price_as_of: "2026-11-30" }, a), null);
  assert.equal(bridge(body, { ...a, quartiles: [7, 10] }), null);
  assert.equal(bridge(body, { ...a, quartiles: [12, 10, 8] }), null);
  assert.equal(bridge(body, { ...a, entries: { ...a.entries, eps: { ...rev, split: true } } }), null);
  assert.equal(bridge(body, { ...a, entries: { ...a.entries, sales: { ...rev, id: "other" } } })?.cases.length, 0);
});
import { renderToStaticMarkup } from "react-dom/server";
import {
  costs,
  dividend,
  multiple,
  highDividend,
  value,
  minor,
  split,
  scenario,
  score,
  capacity,
  type Year,
} from "../lib/discovery/math";
import { hypothesis, challenge, compare, safe, shock, business, type Version } from "../lib/discovery/research";
import { outcome, evaluate, portfolio } from "../lib/discovery/evaluate";
import { Evidence } from "../components/DiscoveryDetail";

test("分割・二重補正防止", () => {
  const a = { date: "2026-12-29", adj_factor: 1 / 3 };
  const s = split("2026-12-02", "2026-12-30", 9270, 3645, [a])!;
  assert.equal(s.pct.toFixed(2), "17.96");
  assert.equal(s.perShare(90), 30);
  assert.equal(s.shares(300), 900);
  assert.equal(split("2026-12-02", "2026-12-30", 9270, 3645, [a, a]), null);
});
test("感応度・供給・単位", () => {
  const items = [
    [50, -0.3],
    [80, -0.1],
    [150, 0.05],
    [20, -0.1],
  ].map(([amount, change]) => ({ amount, change, pass: 0, months: 12, hedge: 0 }));
  assert.equal(costs(items), 17.5);
  items[0].months = 6;
  assert.equal(costs(items), 10);
  const links = (["供給", "利用", "転嫁"] as const).map((role) => ({
    ticker: role,
    role,
    product: "銅",
    unit: "円/t",
    exposure: 200,
    op: 100,
    pass: role === "転嫁" ? 1 : 0,
    source: "https://example.org/ir",
    lag: 1,
  }));
  const event = { product: "銅", change: 0.1, unit: "円/t", source: "https://example.org/stats" };
  assert.deepEqual(
    shock(links, event).map((l) => l.pct || 0),
    [20, -20, 0],
  );
  assert.equal(shock(links, { ...event, unit: "円/月" })[0].pct, null);
  assert.equal(
    capacity({
      units: 100,
      use: 1,
      good: 0.9,
      sell: 0.8,
      demand: 50,
      replace: 20,
      margin: 2,
      fixed: 30,
      startup: 5,
      depreciation: 5,
    }),
    20,
  );
});
test("倍率・還元・高配当と一時配当", () => {
  assert.equal(multiple(800, [100, 120, 144, 172.8])!.peg.toFixed(2), "0.40");
  assert.equal(multiple(800, [100, -1, 144, 172.8]), null);
  assert.equal(multiple(800, [100, 100, 100, 100]), null);
  assert.equal(value(3000, 100, 172.8, 15, 0, 0)!.pricePct.toFixed(1), "-13.6");
  assert.equal(value(3000, 100, 172.8, 15, null, 0)!.totalPct, null);
  assert.ok(highDividend(1000, 50, [100, 110, 121, 133.1]).pass);
  assert.ok(!highDividend(1000, 50, [100, 150, 145, 190]).pass);
  assert.ok(!highDividend(1000, null, [100, 110, 121, 133.1]).pass);
  assert.equal(dividend(1000, 150, 2000, 0.2, 0).ordinary, 30);
  assert.equal(dividend(1000, 150, 2000, 0.4, 0).ordinary, 60);
  assert.equal(dividend(1000, 150, 2000, 0, 0.03).ordinary, 60);
  assert.deepEqual(dividend(1000, 150, 2000, 0.4, 0.03), { ordinary: 60, yield: 6, opDelta: 0 });
});
test("軽微な案件の境界・反対符号・重複", () => {
  const small = { period: "F0", op: 0.4, net: 0.3, group: "工場" };
  const check = (a: (typeof small)[]) => minor(a, [100, 100, 100], 1000, true);
  assert.ok(check([small, small]));
  assert.ok(!check([{ ...small, op: -1 }]));
  assert.ok(!check([{ ...small, net: 1.2 }]));
  assert.ok(!check([small, { ...small, group: "b" }, { ...small, group: "c" }, { ...small, op: -0.8 }]));
  assert.ok(!minor([{ ...small, op: null }], [100, 100, 100], 1000, true));
});
test("予想・範囲変更・年度変更", () => {
  const years: Year[] = [0, 1, 2, 3].map((i) => ({
    end: 2027 + i + "-03",
    scope: "連結",
    segments: [{ q: 100 + i, price: 10 + i, variable: 6, fixed: 200, fx: 1 }],
    elimination: 0,
    opAdjust: 0,
    nonOp: 0,
    interest: 0,
    special: 0,
    tax: 0.3,
    minority: 0,
    shares: 10,
    ordinary: 3,
    ocf: 100,
    capex: 50,
    effects: Array(2).fill({ id: "同一", amount: 30, included: 20 }),
  }));
  const run = () => scenario(100, years, 10, 9, 0);
  assert.equal(run()?.projected[0]?.op, 210);
  assert.equal(run()?.projected[1]?.sales, 1111);
  years[1].scope = "単独";
  assert.equal(run(), null);
  years[1].scope = "連結";
  years[2].end = "2029-12";
  assert.equal(run(), null);
});
test("資料・転換・訂正・質問者・否定・未公表", () => {
  const r = {
    id: "x",
    page: "p2",
    pages: ["p2"],
    topic: "配当",
    old: "未定",
    now: "方針変更",
    at: "2026-03-01",
    received: "2026-03-02",
    speaker: "質問者",
    level: "実行",
  };
  const data = [
    r,
    { ...r, negative: true, speaker: "社長" },
    { ...r, id: "new", speaker: "社長", now: "方針 変更" },
    { ...r, now: "増額", received: "2026-04-01" },
  ];
  assert.deepEqual(
    compare(data, "2026-03-31").map((x) => x.level),
    ["外部要請", "否定"],
  );
  assert.equal(compare([{ ...r, speaker: "CFO" }], "2026-03-31")[0].level, "手掛かり");
  assert.equal(compare([{ ...r, pages: [] }], "2026-03-31").length, 0);
});
test("事業・反証・表示・リンク", () => {
  assert.equal(business("銀行業").group, "金融");
  const row = { body: { sector: "化学", op: 20, sales: 12 }, stage: "見送り", tags: ["業績急変"] } as Version;
  assert.match(hypothesis(row).reason, /10％超/);
  assert.equal(challenge(row).score.possible, 25);
  assert.deepEqual(score([null, null, null, null, null, null, null]), { points: 0, possible: 0, max: 100 });
  assert.equal(safe("javascript:alert(1)"), null);
  assert.ok(!renderToStaticMarkup(<Evidence href="https://evil.com@localhost" label="x" />).includes("href"));
});
test("検証・見送り・配当・TOPIX・未成熟・仮想口座", () => {
  const days = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-12"];
  const bar = { open: 100, close: 100, factor: 1, dividend: 0 };
  const tape = {
    days,
    bars: {
      A: Object.fromEntries(
        days.map((d, i) => [
          d,
          i > 1 ? { open: 50, close: 50, factor: i === 2 ? 0.5 : 1, dividend: i === 2 ? 1 : 0 } : bar,
        ]),
      ),
      TOPIX: Object.fromEntries(days.map((d) => [d, bar])),
    },
  };
  const p = { day: days[0], ticker: "A", rank: 1, group: "見送り" };
  assert.equal(outcome(tape, p, 5).start, days[1]);
  assert.equal(outcome(tape, p, 20).status, "未成熟");
  assert.equal(outcome(tape, p, 5, 0, true).net?.toFixed(3), "0.018");
  assert.equal(evaluate(tape, [p]).rows[0].excess, 0);
  assert.equal(portfolio(tape, [p, p]).missed[0].reason, "重複");
});

test("配当区分の一致、途中の現金化、対照欠損、二重調整の排除", () => {
  const days = ["2027-01-04","2027-01-05","2027-01-06","2027-01-07","2027-01-08"];
  const p = { day:"2027-01-01",ticker:"A",rank:1,group:"優先調査",control:"C",sector:"X" };
  const bar = {open:100,close:100,factor:1,dividend:0};
  const tape: import("../lib/discovery/evaluate").Tape = { days, bars: {
    A: { [days[0]]:bar,[days[1]]:{...bar,dividend:2,cashout:110,close:null} },
    C: Object.fromEntries(days.map(d=>[d,{...bar,close:105}])),
    TOPIX: Object.fromEntries(days.map(d=>[d,{...bar,dividend:undefined}]))
  }};
  const r = evaluate(tape,[p]).rows[0];
  assert.equal(r.excess?.toFixed(2),"0.10");
  assert.equal(r.withDividends.excess,null);
  assert.equal(r.withDividends.controlExcess?.toFixed(2),"0.07");
  assert.equal(r.sectorExcess,null);
  tape.bars.C[days[3]].totalReturn = true;
  assert.equal(evaluate(tape,[p]).rows[0].controlExcess,null);
  assert.equal(portfolio(tape,[p]).status,"確定");
});
