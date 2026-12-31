import { normalize, type FeedItem } from "./model";
import type { NewsStreamItem } from "@/types/news";
export type InvestorAlert = FeedItem & {
  event_type: "edinet_investor";
  disclosed_at: string;
  detected_at: string;
};
export type Criteria = { category?: string; priority?: string; signal?: string };
export function filterInvestors(
  items: FeedItem[],
  search: string,
  filter: string,
  criteria: Criteria = {},
): InvestorAlert[] {
  const key = normalize(search).toUpperCase();
  return items
    .filter(
      (i) =>
        (filter !== "unread" || !i.is_read) &&
        (filter !== "starred" || i.is_starred) &&
        (!criteria.category || (i.payload.category ?? "individual") === criteria.category) &&
        (!criteria.priority || i.payload.priority === criteria.priority) &&
        (!criteria.signal || i.payload.signals?.includes(criteria.signal)) &&
        [
          i.ticker,
          i.company,
          i.payload.name,
          i.payload.title,
          ...(i.payload.members ?? []).flatMap((m) => [m.name, m.source ?? "", m.code ?? ""]),
        ].some((s) => normalize(s).toUpperCase().includes(key)),
    )
    .map((i) => ({
      ...i,
      event_type: "edinet_investor",
      disclosed_at: i.submitted,
      detected_at: i.detected,
    }));
}

// Only expose the merged prefix covered by the news query. Older EDINET rows stay buffered.
export function mergeNews(news: NewsStreamItem[], extra: FeedItem[], sort: string, more: boolean) {
  const rows = [...new Map(news.map((r) => [r.stream_id, r])).values()];
  const published = sort === "published";
  function time(r: NewsStreamItem | FeedItem) {
    if ("payload" in r) return Date.parse(r.submitted);
    if (published && r.report_type === "company_news" && r.published_date && !r.published_at)
      return Date.parse(r.published_date + "T00:00:00+09:00");
    return Date.parse(published ? (r.published_at ?? r.sort_at) : r.sort_at);
  }
  const sorted = [...extra].sort((a, b) => time(b) - time(a) || a.id.localeCompare(b.id));
  const result: (NewsStreamItem | FeedItem)[] = [];
  let index = 0;
  for (const row of rows) {
    while (sort !== "importance" && index < sorted.length && time(sorted[index]) >= time(row))
      result.push(sorted[index++]);
    result.push(row);
  }
  if (!more) result.push(...sorted.slice(index));
  return result;
}
