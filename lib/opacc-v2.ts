export interface AnalysisSummary {
  schema: 1; card_id: string; revision: string; ticker: string; company_name: string;
  disclosure_id?: string;
  pilot?: { disclosed_at?: string | null };
  period: { fy_end: string; quarter: number; standard: string; scope: string };
  calculation: { candidate: boolean; classification: string; verified_acceleration_pt: string | null;
    recovery_kind?: "turnaround" | "loss_reduction"; prior_op_yen?: string; current_op_yen?: string;
    current_profit_yoy_change_yen?: string; loss_reduction_pct?: string | null; current_yoy?: string | null;
    profit_yoy_change_improvement_yen: string; classification_scope?: string; classification_note?: string; rounding_interval_pt?: string[] };
  completed_at: string; factor: string; verification: string; limitations: string[];
}
export interface AnalysisDetail extends AnalysisSummary {
  pl: string;
  analysis: { factor: string; sections: { heading: string; paragraphs: string[] }[];
    brief?: {driver: string; outlook: string; plan: string; next: string};
    evidence: { source_id: string; page: number; quote: string }[] };
  source_index: { id: string; title: string; url: string; published_at: string; sha256: string; link_status?: string }[];
}
function validCalculation(c: AnalysisSummary["calculation"]) {
  if (c.recovery_kind === undefined)
    return typeof c.verified_acceleration_pt === "string" && c.verified_acceleration_pt.trim() !== "" &&
      Number.isFinite(Number(c.verified_acceleration_pt)) && Number(c.verified_acceleration_pt) >= 10;
  if (c.verified_acceleration_pt !== null || c.current_yoy !== null) return false;
  const amounts=[c.prior_op_yen,c.current_op_yen,c.current_profit_yoy_change_yen];
  if (!amounts.every(x=>typeof x==="string" && /^-?\d+$/.test(x) && Number.isSafeInteger(Number(x)))) return false;
  const [prev,now,change]=amounts.map(Number);
  if (change !== now-prev) return false;
  if (c.recovery_kind==="turnaround") return prev<=0 && now>0 && c.loss_reduction_pct===null;
  return c.recovery_kind==="loss_reduction" && prev<0 && now<0 && 2*now>=prev &&
    typeof c.loss_reduction_pct==="string" && Math.abs(Number(c.loss_reduction_pct)-100*change/(-prev))<1e-9;
}
export function filingLink(source: AnalysisDetail["source_index"][number], page: number) {
  if (!Number.isSafeInteger(page) || page<1 || source.link_status!=="verified_external_bytes" ||
      !/^[a-f0-9]{64}$/.test(source.sha256) || !/^\d{14}$/.test(source.id)) return;
  const m=/^https:\/\/(?:www\.release\.tdnet\.info\/inbs\/1401|www2\.jpx\.co\.jp\/disc\/[0-9A-Z]{4}0\/1401|fs2\.magicalir\.net\/tdnet\/20\d\d\/[0-9A-Z]{4}\/)(\d{14})\.pdf$/.exec(source.url);
  if (m && m[1]===source.id) return source.url+'#page='+page;
}
export function validSummary(x: unknown): x is AnalysisSummary {
  if (!x || typeof x !== "object") return false;
  const v = x as AnalysisSummary;
  return v.schema === 1 && /^[a-f0-9]{64}$/.test(v.card_id ?? "") && /^[a-f0-9]{64}$/.test(v.revision ?? "") &&
    typeof v.company_name === "string" && typeof v.ticker === "string" && /^[0-9A-Z]{4}$/.test(v.ticker) &&
    !!v.period && typeof v.period.fy_end === "string" && [1,2,3,4].includes(v.period.quarter) &&
    v.calculation?.candidate === true && validCalculation(v.calculation) &&
    typeof v.calculation.profit_yoy_change_improvement_yen === "string" && Number.isFinite(Number(v.calculation.profit_yoy_change_improvement_yen)) &&
    typeof v.factor === "string" && typeof v.verification === "string" && Number.isFinite(Date.parse(v.completed_at)) &&
    Array.isArray(v.limitations) && v.limitations.every(s => typeof s === "string");
}
export function uniqueCards(rows: unknown[]): AnalysisSummary[] {
  const map = new Map<string, AnalysisSummary>();
  for (const row of rows) {
    if (!validSummary(row)) continue;
    const old = map.get(row.card_id);
    if (!old || Date.parse(row.completed_at) > Date.parse(old.completed_at)) map.set(row.card_id,row);
  }
  return [...map.values()].sort((a,b) => Date.parse(b.completed_at)-Date.parse(a.completed_at));
}
export interface DisclosureNotice {
  ticker: string; disclosed_at: string | null; pdf_url: string | null; source_url: string | null;
}
const JST_OFFSET = 9 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
export function jstDayWindow(now: number) {
  const start = Math.floor((now + JST_OFFSET) / DAY) * DAY - JST_OFFSET;
  return { start, end: start + DAY, key: new Date(start + JST_OFFSET).toISOString().slice(0,10) };
}
function zonedInstant(value: string | null): number {
  return typeof value === "string" && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN;
}
function noticeDocumentId(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    let u = new URL(value);
    if (u.hostname === "webapi.yanoshin.jp" && u.pathname === "/rd.php") u = new URL(decodeURIComponent(u.search.slice(1)));
    if (u.protocol !== "https:") return undefined;
    return /\/1401(\d{14})\.pdf$/i.exec(u.pathname)?.[1];
  } catch { return undefined; }
}
/** Use the announcement time, never a date encoded in the document ID or the report completion time. */
export function cardsForDisclosureDay(cards: AnalysisSummary[], notices: DisclosureNotice[], day: string, now: number) {
  const start=Date.parse(day+"T00:00:00+09:00");
  const onDay=(time:number)=>time>=start && time<start+DAY && time<=now;
  const announced = new Set<string>();
  for (const notice of notices) {
    if (!onDay(zonedInstant(notice.disclosed_at))) continue;
    for (const url of [notice.pdf_url,notice.source_url]) {
      const id=noticeDocumentId(url);if(id)announced.add(`${notice.ticker}:${id}`);
    }
  }
  return cards.filter(card=>{
    const time=zonedInstant(card.pilot?.disclosed_at ?? null);
    if (Number.isFinite(time)) return onDay(time);
    // Older cards have no embedded timestamp. Require both issuer and exact disclosure.
    return announced.has(card.ticker+":"+card.disclosure_id);
  });
}
/** Input cards come only from the published cards table, never jobs or version history. */
export function countTodayPublished(cards: AnalysisSummary[], notices: DisclosureNotice[], now: number): number {
  const counted = new Set<string>();
  for (const card of cardsForDisclosureDay(cards,notices,jstDayWindow(now).key,now)) {
    const completed=zonedInstant(card.completed_at);
    if (/^\d{14}$/.test(card.disclosure_id??"") && Number.isFinite(completed) && completed<=now) counted.add(card.card_id);
  }
  return counted.size;
}
export function safeSourceURL(url: string): string | undefined {
  try { const u = new URL(url); return u.protocol === "https:" && !u.username && !u.password ? u.href : undefined; }
  catch { return undefined; }
}
export function validDetail(v: unknown, card: AnalysisSummary): v is AnalysisDetail {
  if (!validSummary(v) || v.card_id !== card.card_id || v.revision !== card.revision ||
    v.ticker !== card.ticker || v.period.fy_end !== card.period.fy_end ||
    v.period.quarter !== card.period.quarter || v.period.scope !== card.period.scope ||
    v.period.standard !== card.period.standard) return false;
  const d = v as AnalysisDetail;
  const brief = d.analysis?.brief;
  if (brief !== undefined && (!brief || ![brief.driver, brief.outlook, brief.plan, brief.next]
    .every(line => typeof line === "string" && line.trim().length > 0 && line.length <= 130))) return false;
  return typeof d.pl === "string" && Array.isArray(d.analysis?.sections) &&
    d.analysis.sections.every(s => typeof s.heading === "string" && Array.isArray(s.paragraphs) && s.paragraphs.every(p => typeof p === "string")) &&
    Array.isArray(d.analysis.evidence) && d.analysis.evidence.every(e => typeof e.source_id === "string" && Number.isInteger(e.page) && e.page>0 && typeof e.quote === "string") &&
    Array.isArray(d.source_index) && d.source_index.every(s => typeof s.id === "string" && typeof s.url === "string" && typeof s.title === "string");
}
