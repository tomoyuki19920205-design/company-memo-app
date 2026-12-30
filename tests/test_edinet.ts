import test from "node:test";
import assert from "node:assert/strict";
import {
  activeAt,
  capture,
  derive,
  identify,
  points,
  pdfUrl,
  type Meta,
  type Table,
  type Period,
  type FeedItem,
  type Filing,
} from "../lib/edinet/model";
import { extract, percent, register, xbrl, csvFacts, unpack, type Fact } from "../lib/edinet/extract";
import { EdinetClient, metadata } from "../lib/edinet/client";
import { nextDays, backoff, resolveCompany } from "../lib/edinet/monitor";
import { change, permission } from "../lib/edinet/server";
import { filterInvestors, mergeNews } from "../lib/edinet/feed";
import type { NewsStreamItem } from "../types/news";
import { POST as cron } from "../app/api/edinet/sync/route";
const person = { name: "検証太郎", code: "E99999", aliases: ["別名"], status: "active" as const, id: "A" };
const period: Period = { since: "2025-01-01", until_at: null, identity_data: person, id: "p" };
const meta: Meta = {
  doc: "S0000001",
  submitted: "2026-11-11T02:44:00Z",
  form: "043A00",
  end: "2027-03-31",
  type: "160",
  title: "半期報告書",
  hidden: false,
  csv: true,
  xbrl: true,
};
const holder = { name: "検証　太郎", pct: "3.33", shares: "2000000", rank: 3 };
const table: Table = { rows: [holder], kind: "major", class: "株式", complete: true, date: "2026-09-30" };
const filing = (
  id: string,
  date: string,
  rows: Table["rows"],
  extra: Partial<Meta> = {},
  complete = true,
): Filing => ({
  meta: { ...meta, doc: id, submitted: date + "T05:00:00Z", ...extra },
  snapshot: capture({ ...table, date, rows, complete }, [period]),
});
const cards = (...rows: Filing[]) => derive(rows, [period]);
test("identity and periods including minute precision", () => {
  for (const name of ["検証 太郎", "検証　太郎", "別名"])
    assert.equal(identify(person, { name, pct: null }), "氏名一致");
  for (const name of ["検証太郎一", "株式会社検証太郎"])
    assert.equal(identify(person, { name, pct: null }), undefined);
  assert.equal(identify(person, { ...holder, code: "E00001" }), undefined);
  assert.equal(identify(person, { ...holder, name: "異表記", code: person.code }), "EDINETコード一致");
  const windows = [{ ...period, since: "2026-09-30T00:00:20Z", until_at: "2026-09-30T01:00:00Z" }];
  assert.deepEqual(
    ["00:00", "00:01", "01:00"].map((t) => activeAt(windows, "2026-09-30T" + t + ":00Z").length),
    [0, 1, 0],
  );
});
test("XBRL interim context overrides fiscal year, preserves rank 11+, no note or prior matches", () => {
  const context = "InterimInstant_No3MajorShareholdersMember";
  const facts = xbrl(
    '<xbrl><context id="' +
      context +
      '"><period><instant>2026-09-30</instant></period></context>' +
      '<unit id="u"><measure>xbrli:pure</measure></unit><unit id="s"><measure>xbrli:shares</measure></unit>' +
      '<jpcrp_cor:NameMajorShareholders contextRef="' +
      context +
      '">検証　太郎</jpcrp_cor:NameMajorShareholders>' +
      '<jpcrp_cor:ShareholdingRatio contextRef="' +
      context +
      '" unitRef="u">0.0333</jpcrp_cor:ShareholdingRatio>' +
      '<jpcrp_cor:NumberOfSharesHeld contextRef="' +
      context +
      '" unitRef="s">2000000</jpcrp_cor:NumberOfSharesHeld>' +
      '<jpcrp_cor:NameMajorShareholders contextRef="Prior1YearInstant_No1MajorShareholdersMember">別名</jpcrp_cor:NameMajorShareholders></xbrl>',
  );
  const parsed = extract(
    [...facts, { ...facts[0], context: "InterimInstant_No11MajorShareholdersMember", value: "他者" }],
    meta,
  );
  assert.equal(parsed.date, "2026-09-30");
  assert.deepEqual(parsed.rows[0], holder);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[1].rank, 11);
  assert.deepEqual(register("（注記）大量保有 検証太郎"), []);
  assert.throws(() => xbrl("<!DOCTYPE doc><doc/>"));
});
test("table units, exact percentage scale, zero, unknown, CSV header", () => {
  const html =
    "<table><tr><th>氏名又は名称</th><th>所有株式数(百株)</th><th>割合(％)</th></tr><tr><td>検証太郎</td><td>20,000</td><td>3.33</td></tr><tr><td>計</td></tr></table>";
  assert.equal(register(html)[0].shares, "2000000");
  assert.equal(register(html.replace("百株", "千株"))[0].shares, "20000000");
  assert.equal(register(html.replace("百株", "単元"))[0].shares, undefined);
  assert.equal(percent("0.0333", "pure"), "3.33");
  assert.equal(percent("0", "pure"), "0.00");
  assert.equal(percent("0.0333", "%"), "0.0333");
  assert.equal(percent("3.33", undefined), null);
  assert.equal(points("13.70", "11.93"), "＋1.77pt");
  assert.equal(points("0.00", "0.01"), "−0.01pt");
  const [fact] = csvFacts(
    '"要素ID"\t"コンテキストID"\t"ユニットID"\t"単位"\t"値"\r\n"jpcrp_cor:ShareholdingRatio"\t"InterimInstant"\t"pure"\t""\t"0.0333"',
  );
  assert.equal(fact.unit, "pure");
});
test("joint-only match, own vs joint total, previous from original, 5% exit", () => {
  const f = (key: string, value: string, context = "FilingDateInstant", unit = "pure"): Fact => ({
    key,
    value,
    context,
    unit,
  });
  const ratio = "HoldingRatioOfShareCertificatesEtc",
    joint = "JointHolder2Member",
    self = "FilerLargeVolumeHolder1Member";
  const facts = [
    f("DateWhenFilingRequirementAroseCoverPage", "2026-11-04"),
    f("NameCoverPage", "提出者"),
    f("Name", "提出者", self),
    f("Name", "検証太郎", joint),
    f(ratio, "0.1370", joint),
    f(ratio + "PerLastReport", "0.1193", joint),
    f("TotalNumberOfStocksEtcHeld", "1463900", joint, "shares"),
    f(ratio, "0.20"),
    f(ratio, "0.063", self),
  ];
  const t = extract(facts, { ...meta, type: "350", form: "010002", filer: "E88888" });
  const item = { meta, snapshot: capture(t, [period]) };
  const [c] = cards(item);
  assert.deepEqual(
    [c.pct, c.previous, c.total, c.shares, c.method],
    ["13.70", "11.93", "20.00", "1463900", "氏名一致"],
  );
  assert.equal(
    cards({ ...item, snapshot: capture({ ...t, rows: [{ ...holder, pct: "4.22" }] }, [period]) })[0].pct,
    "4.22",
  );
  assert.equal(
    cards({
      ...item,
      snapshot: capture({ ...t, rows: [{ ...holder, pct: null }], total: "22.00" }, [period]),
    })[0].pct,
    null,
  );
});
test("complete vs missing, unchanged, off register, retraction, chained correction and recomputation", () => {
  const first = filing("a", "2026-03-31", [holder]),
    second = filing("b", "2026-09-30", [holder]);
  const absent = filing("a", "2026-03-31", []);
  assert.equal(cards(second)[0].label, "大株主掲載");
  assert.equal(cards(absent, second)[0].label, "大株主新登場");
  assert.equal(cards(filing("a", "2026-03-31", [], {}, false), second)[0].label, "大株主掲載");
  assert.equal(cards(first, second).length, 2);
  assert.equal(cards(first, filing("b", "2026-09-30", []))[1].label, "大株主欄から外れる");
  assert.equal(cards(first, filing("b", "2026-09-30", [], {}, false)).length, 1);
  const fix = filing(
    "c",
    "2026-03-31",
    [{ ...holder, pct: "3.40" }],
    { submitted: "2026-10-01", parent: "a" },
    false,
  );
  const fix2 = filing(
    "d",
    "2026-03-31",
    [{ ...holder, pct: "3.50" }],
    { submitted: "2026-10-02", parent: "c" },
    false,
  );
  assert.equal(cards(first, second, fix, fix2).find((c) => c.doc === "b")?.previous, "3.50");
  assert.equal(cards(first, second, fix, fix2).at(-1)?.before, "3.40");
  fix.meta.hidden = true;
  assert.equal(cards(first, second, fix, fix2).at(-1)?.previous, "3.33");
  first.meta.historical = true;
  assert.equal(cards(first, second).length, 1);
  assert.equal(cards(first, second)[0].previous, "3.33");
});
test("auth gates, viewer cannot mutate watchlist, flags always bound to session, worker rejects missing bearer", async () => {
  const user = { id: "u", email: "a@example.test" };
  assert.equal(permission(null, true), 401);
  assert.equal(permission(user, false), 403);
  assert.deepEqual(permission(user, true, "other"), { id: "u", admin: false });
  assert.deepEqual(permission(user, true, "other,u"), { id: "u", admin: true });
  const save = { action: "save", name: "検証", status: "active", aliases: [] };
  assert.equal(change(save, { id: "u", admin: false }), 403);
  assert.ok(typeof change(save, { id: "u", admin: true }) === "object");
  const op = change(
    {
      action: "flag",
      field: "is_read",
      value: true,
      id: "00000000-0000-0000-0000-000000000000",
      user_id: "other",
    },
    { id: "u", admin: false },
  );
  assert.equal(typeof op === "object" && op.flag?.user_id, "u");
  assert.equal(
    (await cron(new Request("https://example.test/api/edinet/sync", { method: "POST" }))).status,
    401,
  );
});
test("API count validation, HTTP 200 error payloads, ZIP failure and redaction", async () => {
  for (const [data, reason] of [
    [{ statusCode: 401 }, "auth"],
    [{ statusCode: 429 }, "rate"],
    [{ metadata: { status: 200, resultset: { count: 1 } }, results: [] }, "invalid"],
  ] as const) {
    await assert.rejects(
      new EdinetClient("private", async () => Buffer.from(JSON.stringify(data)), 0).list("2026-09-30"),
      new RegExp(reason),
    );
  }
  await assert.rejects(
    new EdinetClient("private", async (url) => {
      throw Error(url.href);
    }).list("2026-09-30"),
    { message: "network" },
  );
  await assert.rejects(unpack(Buffer.from("bad"), false));
  assert.equal(pdfUrl("../"), undefined);
});
test("issuer mapping, backlog days and bounded retry", () => {
  const companies = [{ ticker_code: "418A", edinet_code: "E11111" }];
  assert.equal(resolveCompany(companies, { ...meta, issuer: "E11111" }), "418A");
  assert.equal(resolveCompany(companies, { ...meta, security: "418A0" }), "418A");
  assert.throws(() => resolveCompany(companies, { ...meta, issuer: "E22222" }, "418A"));
  assert.deepEqual(nextDays("2026-11-03", "2026-10-01", "2026-10-31"), [
    "2026-11-03",
    "2026-11-02",
    "2026-11-01",
  ]);
  assert.ok(backoff(1) < backoff(2) && backoff(100) <= 86400);
});
test("NEWS merged prefix, stable source IDs and search across older pages", () => {
  const news = Array.from(
    { length: 100 },
    (_, i) => ({ stream_id: "n" + i, sort_at: new Date(1000000 - i * 1000).toISOString() }) as NewsStreamItem,
  );
  const item = {
    ticker: "418A",
    company: "検証",
    payload: cards(filing("a", "2026-09-30", [holder]))[0],
    submitted: new Date(932000).toISOString(),
    id: "edinet:1",
  } as FeedItem;
  assert.equal(mergeNews(news.slice(0, 50), [item], "newest", true).length, 50);
  const full = mergeNews([...news, news[0]], [item], "newest", false);
  assert.equal(full.length, 101);
  assert.equal(full[68], item);
  assert.equal(filterInvestors([item], "検証 太郎", "all").length, 1);
  assert.equal(filterInvestors([item], "418a", "starred").length, 0);
});

test("regular change reports can point to earlier documents without being amendments", () => {
  const base = {
    docID:"S0000002", parentDocID:"S0000001", formCode:"010002", submitDateTime:"2026-11-09 16:44",
    withdrawalStatus:"0", disclosureStatus:"0", legalStatus:"1", xbrlFlag:"1", docDescription:"変更報告書",
  };
  const change = metadata({...base,docTypeCode:"350"});
  assert.equal(change.parent, undefined);
  assert.equal(change.predecessor, base.parentDocID);
  const snapshot = capture({...table,kind:"change",class:"株券等",rows:[{...holder,pct:"13.70",reported:"11.93"}]},[period]);
  const [card] = derive([{meta:change,snapshot}],[period]);
  assert.deepEqual([card.label,card.pct,card.previous,card.parent],["変更報告","13.70","11.93",undefined]);
  const correction = metadata({...base,docTypeCode:"360"});
  assert.equal(correction.parent, base.parentDocID);
  assert.equal(derive([{meta:correction,snapshot}],[period]).length,0);
});
