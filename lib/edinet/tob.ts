import { classify, type Offer } from "./signals";
import type { Card } from "./model";

export type Disclosure = {
  ticker: string;
  company_name: string;
  disclosed_at: string;
  headline: string;
  source_title?: string | null;
  pdf_url?: string | null;
  source_url?: string | null;
};
export function official(url?: string | null) {
  if (!url) return;
  try {
    const u = new URL(url);
    if (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.search &&
      !u.hash &&
      ["www.release.tdnet.info", "www2.jpx.co.jp", "www.jpx.co.jp"].includes(u.hostname) &&
      /^\/[A-Za-z0-9_./-]+\.pdf$/i.test(u.pathname)
    )
      return u.href;
  } catch {
    /* ignore untrusted links */
  }
}

// Accept only formal first-party announcements with an unambiguous target.
// A buyer's own ticker never becomes the target by default.
export function offersFrom(rows: Disclosure[]) {
  const offers: Offer[] = [];
  for (const row of [...rows].sort((a, b) => Date.parse(a.disclosed_at) - Date.parse(b.disclosed_at))) {
    const url = official(row.pdf_url) ?? official(row.source_url);
    const title = (row.source_title || row.headline || "").normalize("NFKC").replace(/\s+/g, "");
    if (
      !url ||
      !Number.isFinite(Date.parse(row.disclosed_at)) ||
      !title.includes("公開買付") ||
      /訂正|変更|補足|観測|報道|費用|経過|延長/.test(title)
    )
      continue;
    const self = /自己株式の公開買付/.test(title);
    const target = title.match(/^(.{2,80}?)による当社(?:株式|普通株式|株券等).*?公開買付/);
    const buyerSide = title.match(
      /(?:株式|株券等)?\((?:証券)?コード[:：]?([0-9][A-Z0-9]{3})[^)]*\).*?公開買付/,
    );
    if (!self && !target && !buyerSide) continue;
    const ticker = target || self ? row.ticker : buyerSide![1];
    const buyer = target?.[1] ?? row.company_name;
    if (!buyer || !/^\d[A-Z0-9]{3}$/.test(ticker) || (!target && !self && ticker === row.ticker)) continue;
    const status = /撤回|中止/.test(title) ? "撤回" : /結果|終了/.test(title) ? "終了" : undefined;
    const existing = offers.findLast(
      (o) => o.buyer === buyer && o.ticker === ticker && o.state !== "撤回" && o.state !== "終了",
    );
    if (existing) {
      if (existing.state !== "自己株式") {
        if (status) existing.state = status;
        else if (existing.state === "予定" && /開始(?!予定)/.test(title)) existing.state = "開始";
      }
      continue;
    }
    if (status) continue;
    const state = self
      ? "自己株式"
      : /開始予定|実施予定/.test(title)
        ? "予定"
        : /開始/.test(title) && !/先に|予告|公表済/.test(title)
          ? "開始"
          : "未確認";
    offers.push({ ticker, buyer, at: row.disclosed_at, url, state });
  }
  return offers;
}

export function reviseTob(card: Card, offers: Offer[], at: string) {
  const old = card.tob ?? [];
  const tob = classify(offers, card.entry).map((o) => {
    const known = old.find((x) => x.url === o.url);
    return { ...o, later: known ? known.later : at };
  });
  const signals = (card.signals ?? []).filter((s) => s !== "tob");
  if (tob.some((o) => o.state !== "自己株式")) signals.push("tob");
  return { ...card, tob, signals, initialTob: card.initialTob ?? old };
}
