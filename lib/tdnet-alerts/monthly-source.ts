import { parseMonthlyPdf } from "./monthly-pdf";
import { reportedMonth, type SalesPoint } from "./monthly-sales";

export type MonthlySource = {
  ticker: string; headline: string; disclosed_at: string; pdf_url: string | null; source_url: string | null;
};

export function documentUrls(event: MonthlySource) {
  if (!/^\d{3}[0-9A-Z]$/.test(event.ticker)) return [];
  const url = event.pdf_url || event.source_url || "";
  const archive = url.match(/^https:\/\/www2\.jpx\.co\.jp\/disc\/(\d{3}[0-9A-Z])0\/\d{18}\.pdf$/);
  if (archive && archive[1] === event.ticker) return [url];
  const file = url.match(/^https:\/\/www\.release\.tdnet\.info\/inbs\/(\d{18}\.pdf)$/)?.[1];
  if (!file) return [];
  // A TDnet URL may expire before the following fiscal year starts.
  return ["https://www.release.tdnet.info/inbs/" + file, "https://www2.jpx.co.jp/disc/" + event.ticker + "0/" + file];
}

export async function download(url: string, mode?: "local-discovery") {
  const local = mode === "local-discovery";
  const response = await fetch(url,{redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(local ? 12000 : 4500)});
  const max = (local ? 12 : 6) * 1024 * 1024;
  if (response.status !== 200 || !response.body || Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel();
    throw new Error("Monthly PDF unavailable");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw new Error("Monthly PDF too large");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(Buffer.concat(chunks));
  if (Buffer.from(bytes.subarray(0,5)).toString() !== "%PDF-") throw new Error("Invalid monthly PDF");
  return bytes;
}

export async function readMonthly(event: MonthlySource): Promise<SalesPoint[]> {
  const urls = documentUrls(event);
  if (!urls.length) return [];
  const bytes = await download(urls[0]).catch(error => {
    if (!urls[1]) throw error;
    return download(urls[1]);
  });
  return parseMonthlyPdf(bytes,event.headline,event.disclosed_at,event.ticker);
}

export async function completeHistory(current: MonthlySource, points: SalesPoint[], older: MonthlySource[],
  read: typeof readMonthly) {
  const result = points.map(p => ({...p}));
  // Fill only exact calendar gaps, never shift the window or overwrite revised figures.
  for (const event of older.slice(0,6)) {
    const missing = result.filter(p => p.ratio === null);
    if (!missing.length) break;
    const month = reportedMonth(event.headline);
    if (event.ticker !== current.ticker || Date.parse(event.disclosed_at) >= Date.parse(current.disclosed_at)
        || (month && !missing.some(p => Number(p.period.slice(5)) === month))) continue;
    const history = await read(event).catch(() => []);
    for (const point of missing) {
      point.ratio = history.find(p => p.period === point.period && p.metric === point.metric)?.ratio ?? null;
    }
  }
  return result;
}
