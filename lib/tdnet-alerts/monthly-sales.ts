/** PDF coordinates in points from the upper left. No OCR or estimated ratios. */
export type Box = { text: string; x: number; y: number; width: number };
export type SalesPoint = { period: string; ratio: number | null; metric?: "total-yoy" };
type Line = { y: number; cells: Box[]; text: string };
const center = (box: Box) => box.x + box.width / 2;
const compact = (s: string) => s.normalize("NFKC").replace(/\s/g, "");

function linesOf(page: Box[]): Line[] {
  const rows: Line[] = [];
  for (const box of [...page].sort((a,b) => a.y-b.y)) {
    const text = compact(box.text);
    if (!text) continue;
    if (!rows.length || box.y - rows.at(-1)!.y > 2.5) rows.push({y:box.y,cells:[],text:""});
    rows.at(-1)!.cells.push({...box, text});
  }
  for (const row of rows) {
    const cells: Box[] = [];
    for (const box of row.cells.sort((a,b) => a.x-b.x)) {
      const prev = cells.at(-1);
      const gap = prev ? box.x - prev.x - prev.width : Infinity;
      // A single cell can consist of several PDF text operators.
      if (prev && gap >= -1 && gap <= (/^月|^%/.test(box.text) ? 4 : 1.8)
        && !(/\.\d+%?$/.test(prev.text) && /^\d+\./.test(box.text))) {
        prev.text += box.text;
        prev.width = box.x + box.width - prev.x;
      } else cells.push(box);
    }
    row.cells = cells;
    row.text = cells.map(c => c.text).join("");
  }
  return rows;
}

const monthPattern = /^(?:(?:\d{2}|\d{4})年)?(0?[1-9]|1[0-2])月(?:度)?$/;
function ratio(text: string) {
  if (!/^\d{1,3}(?:\.\d{1,2}%?|%)$/.test(text)) return null;
  const value = Number(text.replace("%",""));
  // Small unsigned growth rates cannot safely be interpreted as a 100-based index.
  return value >= 20 && value <= 500 ? value : null;
}

function scope(rows: Line[], row: Line, left: number, header: Line) {
  const labels = rows.filter(r => r.y > header.y && Math.abs(r.y-row.y) <= 7)
    .flatMap(r => r.cells.filter(c => center(c) < left)).map(c => c.text).join("");
  if (!/売上|販売高/.test(labels) || /既存|客数|客単価|累計|増減|伸び|計画|予想|百万円|千円/.test(labels)) return false;
  if (/全店/.test(labels)) return true;
  // Vertical merged label (全 above 店), aligned with the sales/customer/unit-price group.
  const column = rows.filter(r => r.y > header.y && r.y >= row.y-10 && r.y <= row.y+36)
    .flatMap(r => r.cells.filter(c => center(c)<left));
  const marker = column.find(c => /^(全|既)$/.test(c.text) && c.y <= row.y+17);
  if (marker) return marker.text === "全" && column.some(c => c.text === "店" && c.y > marker.y && Math.abs(c.x-marker.x)<4);
  // Some companies use a section heading across two half-year tables.
  const section = rows.filter(r => r.y < header.y && header.y-r.y < 180 && r.text.length <= 32
    && /全店|既存店/.test(r.text) && /比較|前年比|前期比|実績|^【?(全店|既存店)】?$/.test(r.text)).at(-1);
  return !!section && section.text.includes("全店") && !section.text.includes("既存");
}

// In rolling tables the year can sit above the first column and each January.
// Keep the evidence tied to the column, even if its sales cell is empty.
function datedMonths(rows: Line[], header: Line, months: Box[], spacing: number, index: number) {
  const years = rows.filter(r => r.y < header.y && header.y-r.y <= 16)
    .flatMap(r => r.cells.filter(c => /^20\d{2}年?$/.test(c.text)));
  const numbers = months.map(c => Number(c.text.match(monthPattern)![1]));
  let year: string | undefined;
  return months.flatMap((box,i) => {
    const month = numbers[i];
    if (i > 0 && month !== numbers[i-1]+1) year = undefined;
    const above = years.filter(c => Math.abs(center(c)-center(box)) < spacing*0.4);
    if (above.length) year = above.length === 1 ? above[0].text.slice(0,4) : undefined;
    year = box.text.match(/^(\d+)年/)?.[1] ?? year;
    const expected = Math.floor(index/12) - (month > index%12+1 ? 1 : 0);
    if (year && !String(expected).endsWith(year)) return [];
    // A repeated month without a year cannot safely identify this year's value.
    if (!year && numbers.indexOf(month) !== numbers.lastIndexOf(month)) return [];
    return [{box,month}];
  });
}

function horizontal(rows: Line[], index: number, add: (month: number, value: number) => void) {
  let header: Line | undefined;
  let columns: ReturnType<typeof datedMonths> = [];
  let left = 0;
  let spacing = 0;
  for (const row of rows) {
    const matches = row.cells.filter(c => monthPattern.test(c.text));
    if (matches.length >= 3) {
      header = row;
      // Some year changes put the first month on a lower baseline.
      const months = rows.filter(r => Math.abs(r.y-row.y)<=6).flatMap(r => r.cells.filter(c => monthPattern.test(c.text)))
        .sort((a,b) => a.x-b.x);
      spacing = Math.min(...months.slice(1).map((m,i) => center(m)-center(months[i])));
      left = center(months[0])-spacing*0.5;
      columns = datedMonths(rows,header,months,spacing,index);
      continue;
    }
    if (!header || spacing < 14 || row.y-header.y>155) continue;
    const numbers = row.cells.filter(c => ratio(c.text) !== null);
    if (!numbers.length || !scope(rows,row,left,header)) continue;
    if (/前月比|金額|増減率|伸長率|前年比増減|円単位/.test(header.text+row.text)) continue;
    for (const {box,month} of columns) {
      const cells = numbers.filter(c => Math.abs(center(c)-center(box)) < spacing*0.46);
      if (cells.length === 1) add(month,ratio(cells[0].text)!);
    }
  }
}

function vertical(rows: Line[], add: (month: number, value: number) => void) {
  // Transposed form with separate 単月 and 累計 rows for each month.
  for (const heading of rows) {
    if (!/全店.*既存店/.test(heading.text) || heading.text.startsWith("既存店")) continue;
    const columns = rows.find(r => r.y>heading.y && r.y-heading.y<28 && /^売上高客数客単価売上高客数客単価$/.test(r.text));
    if (!columns) continue;
    const sales = columns.cells.find(c => c.text==="売上高");
    if (!sales) continue;
    for (const row of rows) {
      if (row.y<=columns.y || row.y-columns.y>440 || !row.text.includes("単月") || row.text.includes("累計")) continue;
      const month = rows.filter(r => Math.abs(r.y-row.y)<12).flatMap(r=>r.cells).find(c => c.x<sales.x && monthPattern.test(c.text));
      const value = row.cells.find(c => Math.abs(center(c)-center(sales))<15 && ratio(c.text)!==null);
      if (month && value) add(Number(month.text.match(monthPattern)![1]),ratio(value.text)!);
    }
  }
}

export function reportedMonth(title: string): number | null {
  const months = new Set(Array.from(compact(title).matchAll(/(?<!\d)(0?[1-9]|1[0-2])月(?!期|\d+日|間)/g), m => Number(m[1])));
  return months.size === 1 ? [...months][0] : null;
}

function period(i: number) {
  return Math.floor(i/12)+"-"+String(i%12+1).padStart(2,"0");
}

// Kyoritsu prints signed changes, with separate amount and percent columns
// under each YoY heading. Only the single-month group total belongs on the card.
function kyoritsuSales(rows: Line[], headline: string, index: number): SalesPoint[] {
  const title = compact(headline).match(/^(20\d{2})年(0?[1-9]|1[0-2])月度経営情報MonthlyReport$/i);
  if (!title || !rows.some(r => r.text.includes("共立メンテナンスグループセグメント別売上状況"))) return [];
  const end = Number(title[1])*12+Number(title[2])-1;
  if (end > index || end < index-2) return [];
  const label = (s:string) => s.replace(/年0(?=\d月)/g,"年");
  const month = title[1]+"年"+Number(title[2])+"月";
  const groups = rows.find(r => label(r.text) === month+"(単月)"+month+"(累計)");
  if (!groups) return [];
  const single = groups.cells.find(c => label(c.text) === month+"(単月)");
  const cumulative = groups.cells.find(c => label(c.text) === month+"(累計)");
  if (!single || !cumulative) return [];
  const boundary = (center(single)+center(cumulative))/2;
  const yoy = rows.filter(r => r.y > groups.y && r.y < groups.y+65)
    .flatMap(r => r.cells.filter(c => /^yoy$/i.test(c.text) && center(c)>center(single) && center(c)<boundary));
  const totals = rows.filter(r => r.y > groups.y && r.text === "合計");
  if (yoy.length !== 1 || totals.length !== 1) return [];
  const values = rows.filter(r => Math.abs(r.y-totals[0].y) <= 12)
    .flatMap(r => r.cells.filter(c => center(c)>center(yoy[0]) && center(c)<boundary && c.text.endsWith("%")));
  if (values.length !== 1) return [];
  const change = values[0].text.replace(/^[−▲△]/,"-");
  if (!/^(?:[+-]\d{1,3}(?:\.\d{1,2})?|0(?:\.0+)?)%$/.test(change)) return [];
  const growth = Number(change.slice(0,-1));
  if (growth < -100) return [];
  return [end-3,end-2,end-1,end].map(i => ({
    period:period(i), ratio:i===end ? growth : null, metric:"total-yoy",
  }));
}

export function extractSales(page: Box[], headline: string, disclosedAt: string, ticker?: string): SalesPoint[] {
  const rows = linesOf(page);
  const day = new Date(Date.parse(disclosedAt)+9*3600_000);
  if (!Number.isFinite(day.getTime())) return [];
  const index = day.getUTCFullYear()*12+day.getUTCMonth();
  if (ticker === "9616") return kyoritsuSales(rows,headline,index);
  const text = rows.map(r => r.text).join("\n");
  if (!/前年(?:同月|同期)?比|前年同月対比|前期比|対前年|対前期/.test(text)
    || !/全/.test(text) || !/売上|販売高/.test(text)) return [];
  const found = new Map<number, Set<number>>();
  const add = (month: number,value: number) => {
    const set = found.get(month) ?? new Set<number>();
    set.add(value);
    found.set(month,set);
  };
  const monthAt = (i: number) => i%12+1;
  const stated = reportedMonth(headline);
  horizontal(rows, index, add);
  vertical(rows, add);
  // A few releases only state one month's value in a sentence. Require a
  // matching month, explicit all-store sales, a YoY label and a percent sign.
  if (stated) {
    for (const line of rows) {
      for (const match of line.text.matchAll(/(?<!\d)(\d{1,2})月(?:度)?(?:の|は|、)*全店(?:舗)?売上(?:高)?(?:は|の|が|、)*(?:対)?前年(?:同月)?比(?:は|で|:|、)*(\d{1,3}(?:\.\d{1,2})?%)(?!増|減|上昇|下落|の増|の減)/g)) {
        const value = ratio(match[2]);
        if (Number(match[1])===stated && value !== null) add(stated,value);
      }
    }
  }
  if (!found.size) return [];
  const end = stated ? index-((monthAt(index)-stated+12)%12)
    : [index,index-1].find(i => found.has(monthAt(i)));
  if (end === undefined || end < index-2 || found.get(monthAt(end))?.size !== 1) return [];
  return [end-3,end-2,end-1,end].map(i => {
    const values = found.get(monthAt(i));
    return {period: period(i),
      ratio:values?.size===1 ? [...values][0] : null};
  });
}
