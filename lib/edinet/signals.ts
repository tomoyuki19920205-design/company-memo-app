import type { Card, Category, Investor, Period, Version, Snapshot, Holding } from "./model";
import { activeAt, dayJst, normalize } from "./model";

export type Offer = {
  buyer: string;
  at: string;
  url: string;
  ticker: string;
  state: "予定" | "開始" | "撤回" | "終了" | "自己株式" | "未確認";
};
type Decision = Offer & { label: string; later?: string };
type Peer = { id: string; name: string; category: Category; date: string; doc: string; pct: string | null };
type Member = Holding & {
  period?: string;
  id: string;
  method: string;
  previous?: string;
  previousDoc?: string;
  previousPurpose?: string;
  source?: string;
  before?: string | null;
  off: boolean;
};
export type Analysis = {
  suspended?: boolean;
  version?: number;
  category?: Category;
  priority?: Investor["priority"];
  members?: Member[];
  signals?: string[];
  labels?: string[];
  previousTotal?: string;
  totalBasis?: string;
  peers?: Peer[];
  entry?: string;
  entryDoc?: string;
  tob?: Decision[];
  initialTob?: Decision[];
  submitted?: string;
  scopeChanged?: boolean;
};
export const conditions = {
  five: "新規・再突破",
  purpose: "保有目的",
  levels: "10・15・20%",
  multi: "複数アクティビスト",
  mixed: "個人＋アクティビスト",
  tob: "TOB",
  individuals: "複数個人",
};
const exceeds = (pct: string, n: number) => {
  const [a, b = ""] = pct.split(".");
  return Number(a) > n || (Number(a) === n && /[1-9]/.test(b));
};
const equal = (pct: string, n: number) => !exceeds(pct, n) && Number(pct.split(".")[0]) === n;
const overFive = (pct?: string | null) => !!pct && exceeds(pct, 5);
const textOf = (row?: Holding) => [row?.purpose, row?.proposal].filter(Boolean).join("／");
const pure = (s: string) =>
  /^純投資(?:のみ|目的|を目的とする|です)?[。.]?(?:\/(?:該当事項はありません|該当なし|なし)[。.]?)?$/.test(
    normalize(s),
  );
export function intention(raw: string) {
  const s = normalize(raw)
    .replace(/【[^】]*】/g, "")
    .replace(/\/該当(?:事項)?(?:なし|はありません)[。.]?$/, "");
  if (!/重要提案行為|経営改善/.test(s) || /^(?:重要提案行為等?|重要提案行為等?の有無)$/.test(s)) return;
  const negative =
    /予定[はがも]?な|予定[はがも]?ありませ|行わな|行いませ|行っていな|意向[はがも]?な|しない|ありません|否定/.test(
      s,
    );
  const possible = /可能性|場合があ|検討|あり得|ことがある/.test(s);
  const done = /行った|行いました|実施した|提案した|実施済/.test(s);
  const will = /行う(?:予定です|意向|方針|ことを目的|[。／]|$)|行います|実施する|経営改善を求め/.test(s);
  if (negative) return possible || done || will ? "要確認" : undefined;
  if (done) return "提案実施";
  if (possible) return "提案の可能性";
  return will ? "提案意向" : "要確認";
}

export function levels(now: string, old?: string) {
  const result: string[] = [];
  if (!old) return result;
  for (const n of [10, 15, 20]) {
    if (exceeds(old, n)) continue;
    if (exceeds(now, n)) result.push(n + "%突破");
    else if (equal(now, n) && !equal(old, n)) result.push(n + "%到達");
  }
  return result;
}

export function classify(offers: Offer[], entry?: string): Decision[] {
  return offers.map((o) => {
    const day = dayJst(Date.parse(o.at));
    const label =
      o.state === "自己株式"
        ? "自己株TOB"
        : !entry || o.state === "未確認"
          ? "判定保留"
          : entry === day
            ? "同日・前後不明"
            : entry < day
              ? "TOB公表前"
              : "TOB公表後";
    return { ...o, label };
  });
}

function flag(c: Card, signal: string, label: string) {
  if (!c.signals!.includes(signal)) c.signals!.push(signal);
  if (!c.labels!.includes(label)) c.labels!.push(label);
}
function ratios(c: Card, scope: string, now?: string | null, old?: string, reentry = false) {
  if (!now) return;
  if (c.kind === "large") {
    if (overFive(now)) flag(c, "five", scope + "・" + (reentry ? "5%再突破" : "新規5%超"));
    else if (equal(now, 5)) flag(c, "five", scope + "・新規報告・境界未確認");
  }
  for (const label of levels(now, old)) flag(c, "levels", scope + "・" + label);
}

const actor = (i: Investor) => i.target ?? i.id;
const category = (i: Investor) => i.category ?? "individual";
type History = { version: Version; before?: Snapshot }[];
const positive = (v: Version, id: string) => {
  const match = v.table.matches[id];
  return !!match && (v.table.kind === "major" || overFive(match.pct) || overFive(v.table.total));
};

// One issuer per invocation. Keep current versions by root so a correction replaces its
// own evidence, even when a newer reporting period has already been published.
export function enrich(cards: Card[], history: History, periods: Period[], offers: Offer[], days: number) {
  const result: Card[] = [];
  const versions = new Map<string, Version>();
  const pairs = new Map<string, Set<string>>();
  const membership = new Map<string, Map<string, string>>();
  const byDoc = new Map<string, Card[]>();
  for (const c of cards) {
    const list = byDoc.get(c.doc) ?? [];
    list.push(c);
    byDoc.set(c.doc, list);
  }
  for (const { version } of history) {
    const { latest, table: t, root } = version;
    versions.set(root.doc, version);
    const relevant = [...versions.values()].filter((v) => v.table.class === t.class);
    const ordered = relevant.sort(
      (a, b) =>
        (b.table.date ?? "").localeCompare(a.table.date ?? "") ||
        Date.parse(b.root.submitted) - Date.parse(a.root.submitted),
    );
    const active = activeAt(periods, latest.submitted);
    // Freeze the target at each submission. Reuse the lookup for all peers and prior filings.
    membership.set(latest.doc, new Map(active.map(({ identity_data: i }) => [i.id, actor(i)])));
    const sameActor = (v: Version, i: Investor) =>
      v.latest.historical || membership.get(v.latest.doc)?.get(i.id) === actor(i);
    const output = new Map<string, Card>();
    const own = byDoc.get(latest.doc) ?? [];
    const major = t.kind === "major";
    const earlier = ordered.filter(
      (v) =>
        v.root.doc !== root.doc &&
        Date.parse(v.root.submitted) < Date.parse(root.submitted) &&
        (v.table.kind === "major") === major &&
        (!t.date || !v.table.date || v.table.date <= t.date),
    );
    for (const base of own) {
      const person = active.find((p) => p.id === base.period)!.identity_data;
      const key = actor(person);
      if (output.has(key)) continue;
      const grouped = own.filter((c) =>
        active.some((p) => p.id === c.period && actor(p.identity_data) === key),
      );
      const primary =
        grouped.find((c) => overFive(c.pct)) ?? grouped.find((c) => t.matches[c.investor]) ?? base;
      const card: Card = {
        ...primary,
        investor: key,
        name: person.display ?? person.name,
        category: category(person),
        priority: person.priority,
        version: 3,
        submitted: latest.submitted,
        members: [],
        labels: [],
        signals: [],
        peers: [],
      };
      output.set(key, card);
      const group = active.map((p) => p.identity_data).filter((i) => actor(i) === key);

      if (!major && t.total != null) {
        const last = earlier.find(
          (v) =>
            v.table.reportingCode === t.reportingCode &&
            group.some((i) => sameActor(v, i) && v.table.matches[i.id]),
        );
        if (last && t.reportingCode && t.composition && t.composition === last.table.composition) {
          card.previousTotal = last.table.total;
          card.totalBasis = last.latest.doc;
        } else if (last) card.scopeChanged = true;
        ratios(
          card,
          "共同保有合計",
          t.total,
          card.previousTotal,
          !!card.previousTotal && !overFive(card.previousTotal),
        );
      }
      for (const i of group) {
        const row = t.matches[i.id];
        const c = grouped.find((c) => c.investor === i.id);
        if (!row && !c) continue;
        const prior = earlier.find((v) => v.table.matches[i.id]);
        const old = prior?.table.matches[i.id];
        const purpose = textOf(row);
        const previousPurpose = textOf(old);
        const previous = c ? c.previous : (row?.reported ?? old?.pct ?? undefined);
        card.members!.push({
          ...row,
          name: i.name,
          code: row?.code ?? i.code ?? undefined,
          pct: row?.pct ?? null,
          id: i.id,
          period: active.find((p) => p.identity_data.id === i.id)?.id,
          method: row?.method ?? c!.method,
          source: row?.name,
          off: !row,
          previous,
          previousDoc: prior?.latest.doc,
          previousPurpose,
          before: c?.before,
        });
        if (!row || major || (latest.parent && !c)) continue;
        const scope = group.length > 1 ? i.name : "本人";
        ratios(card, scope, row.pct, previous, !!previous && !overFive(previous));
        const label = intention(purpose);
        if (label)
          flag(
            card,
            "purpose",
            scope + "・" + (pure(previousPurpose) && label !== "要確認" ? "目的変更・" : "") + label,
          );
      }
      if (!major) {
        // Trace only the current uninterrupted reporting spell. A change alone cannot date entry.
        const series = [
          version,
          ...earlier.filter((v) => group.some((i) => sameActor(v, i) && v.table.matches[i.id])),
        ];
        for (const v of series) {
          if (!group.some((i) => positive(v, i.id))) break;
          if (v.table.kind === "large" && v.table.date) {
            card.entry = v.table.date;
            card.entryDoc = v.latest.doc;
          }
        }

        card.tob = classify(offers, card.entry);
        if (card.tob.some((o) => o.state !== "自己株式")) card.signals!.push("tob");
      }
    }
    // Evaluate the complete register before emitting a pair. All identities of one
    // group count once. Unknown or stale evidence cannot create a pair.
    const subjects = new Map<string, Peer>();
    for (const { identity_data: i } of active) {
      if (category(i) === "other") continue;
      const last = ordered.find(
        (v) =>
          sameActor(v, i) &&
          (v.table.matches[i.id] || (v.table.kind === "major" && v.table.checked.includes(i.id))),
      );
      if (!last?.table.date || !positive(last, i.id)) continue;
      const date = last.table.date;
      const age = Date.parse(dayJst(Date.parse(latest.submitted))) - Date.parse(date);
      if (age < 0 || age > days * 86400000) continue;
      const id = actor(i),
        prev = subjects.get(id);
      if (prev && (prev.date > date || (prev.date === date && overFive(prev.pct)))) continue;
      subjects.set(id, {
        id,
        name: i.display ?? i.name,
        category: category(i),
        date,
        doc: last.latest.doc,
        pct: last.table.matches[i.id].pct,
      });
    }
    const oldPairs = pairs.get(t.class) ?? new Set<string>();
    const next = new Set<string>();
    for (const a of subjects.values())
      for (const b of subjects.values()) {
        if (a.id === b.id || Math.abs(Date.parse(a.date) - Date.parse(b.date)) > days * 86400000) continue;
        const pair = [a.id, b.id].sort().join("/");
        next.add(pair);
        const card = output.get(a.id);
        if (!card || a.doc !== latest.doc) continue;
        card.peers!.push(b);
        if (oldPairs.has(pair)) continue;
        const tag =
          a.category !== b.category ? "mixed" : a.category === "individual" ? "individuals" : "multi";
        const count =
          tag === "multi"
            ? "（" + [...subjects.values()].filter((p) => p.category === "activist").length + "組）"
            : "";
        flag(card, tag, conditions[tag] + count);
      }
    pairs.set(t.class, next);
    result.push(...output.values());
  }
  return result;
}
