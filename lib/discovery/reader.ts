import { createHash } from "node:crypto";
import path from "node:path";
import { documentUrls, download } from "../tdnet-alerts/monthly-source";
import { extractSales, type Box } from "../tdnet-alerts/monthly-sales";

type Doc = {
  ticker: string;
  url: string;
  title: string;
  published: string;
  document_id: string;
  revision: string;
};
export type Work = { docs: Doc[]; macro: boolean };
export const hash = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

const topics: Record<string, RegExp> = {
  "能力・供給": /増産|供給不足|逼迫|稼働率|生産能力|新工場|生産開始|量産/,
  需要: /受注|顧客在庫|販売数量|出荷量|新規採用/,
  原価: /原材料|価格転嫁|調達価格|為替予約|原価率|銅価|在庫評価/,
  経営者交代: /代表取締役の異動|社長交代|代表執行役の異動|新社長/,
  事業見直し: /構造改革|不採算|撤退|減損|選択と集中|人員削減|事業譲渡|事業ポートフォリオ/,
  株主還元: /累進配当|配当方針|配当性向|DOE|自己株式|記念配当|特別配当/i,
  "非公開化・大株主": /公開買付|非公開化|大株主|MBO|買付価格/,
  海外: /台湾|北米|米国|欧州|中国|海外|輸出/,
  質疑: /質疑|質問|回答|Q&A|[QA][.:][0-9]/,
  要反証: /否定|未定|未確定|撤回|中止|取り止め|延期|下方修正|見送|遅延|解消|見直し|ありません/,
};
export function signals(text: string) {
  const t = text.normalize("NFKC").replace(/\s+/g, "");
  return Object.keys(topics).filter((k) => topics[k].test(t));
}
export async function scan(doc: Doc, deadline: number) {
  const urls = documentUrls({
    ticker: doc.ticker,
    pdf_url: doc.url,
    source_url: null,
    headline: doc.title,
    disclosed_at: doc.published,
  });
  let data: Uint8Array | undefined,
    url = "";
  for (const u of urls) {
    if (Date.now() >= deadline) break;
    try {
      data = await download(u);
      url = u;
      break;
    } catch {
      continue;
    }
  }
  if (!data) throw Error("PDF未取得");
  const digest = hash(data);
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    cMapUrl: path.join(process.cwd(), "node_modules", "pdfjs-dist", "cmaps") + "/",
    cMapPacked: true,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    const pages = [];
    const sales = [];
    for (let i = 1; i <= Math.min(80, pdf.numPages) && Date.now() < deadline; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const boxes: Box[] = [];
      for (const item of content.items)
        if ("str" in item && item.str.trim())
          boxes.push({
            text: item.str,
            x: item.transform[4],
            y: page.view[3] - item.transform[5],
            width: item.width,
          });
      const text = boxes.map((x) => x.text).join("");
      if (i <= 3 && /月次/.test(doc.title) && doc.published && !sales.length) {
        const date = new Date(Date.parse(doc.published) + 9 * 3600000).toISOString().slice(0, 10);
        sales.push(
          ...extractSales(boxes, doc.title, date, doc.ticker)
            .slice(-13)
            .map((p) => ({ ...p, page: i })),
        );
      }
      pages.push({
        page: i,
        chars: text.length,
        hash: hash(text),
        topics: signals(text),
        unclear: text.length < 40 || /�/.test(text),
      });
      page.cleanup();
    }
    if (!pages.length) throw Error("未読");
    return { digest, url, total: pdf.numPages, pages, sales };
  } finally {
    await task.destroy();
  }
}

const units = { DEXJPUS: "円/USD", WPU102502: "米国銅・黄銅加工品PPI（1982=100）" };
type SymbolId = keyof typeof units;
export function parseSeries(csv: string, symbol: SymbolId, today: string) {
  const [hdr, ...rows] = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (hdr !== "observation_date," + symbol) throw Error("schema");
  const values = rows
    .flatMap((line) => {
      const [day, v] = line.split(",");
      if (v === "." || !v) return [];
      if (
        !/^\d{4}-\d\d-\d\d$/.test(day) ||
        day > today ||
        new Date(day).toISOString().slice(0, 10) !== day ||
        !(Number(v) > 0 && Number(v) < 1e6)
      )
        throw Error("value");
      return [
        {
          day,
          value: Number(v),
          unit: units[symbol],
          source: "https://fred.stlouisfed.org/series/" + symbol,
          symbol,
        },
      ];
    })
    .slice(-18);
  if (values.length < 2 || values.some((p, i) => i > 0 && p.day <= values[i - 1].day)) throw Error("missing");
  const last = values.at(-1)!;
  if (Date.parse(today) - Date.parse(last.day) > 86400000 * (symbol === "DEXJPUS" ? 16 : 100))
    throw Error("stale");
  if (Math.abs(last.value / values.at(-2)!.value - 1) > 0.3) throw Error("jump");
  return values;
}
async function getSeries(symbol: SymbolId) {
  for (const base of ["graph/fredgraph.csv?id=", "data/"]) {
    try {
      const r = await fetch("https://fred.stlouisfed.org/" + base + symbol + (base === "data/" ? ".txt" : ""), {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(4200),
      });
      if (!r.ok || Number(r.headers.get("content-length")) > 1024 * 1024) continue;
      let txt = await r.text();
      if (txt.length > 1024 * 1024) continue;
      if (base === "data/")
        txt =
          "observation_date," +
          symbol +
          "\n" +
          txt
            .split(/\r?\n/)
            .filter((s) => /^\d{4}-\d\d-\d\d\s+/.test(s))
            .map((s) => s.trim().replace(/\s+/, ","))
            .join("\n");
      return parseSeries(txt, symbol, new Date().toISOString().slice(0, 10));
    } catch {
      continue;
    }
  }
  return [];
}
export async function collect(work: Work) {
  const deadline = Date.now() + 34500;
  const docs = [],
    status: Record<string, string> = {},
    series = [];
  if (work.macro) {
    for (const symbol of Object.keys(units) as SymbolId[]) {
      const values = await getSeries(symbol);
      series.push(...values);
      status[symbol] = values.at(-1)?.day ?? "欠測・更新保留";
    }
  }
  for (const doc of work.docs.slice(0, 3)) {
    const ref = { key: doc.document_id, revision: doc.revision };
    try {
      docs.push({ ...ref, ...(await scan(doc, deadline)) });
    } catch {
      docs.push({ ...ref, issue: "取得・抽出失敗または時間上限" });
    }
  }
  return { docs, status, series };
}
