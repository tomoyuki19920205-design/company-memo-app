import type { Fact, Input } from "./research";

type Entry = Pick<Input, "facts">;
export function aiReads(row: Entry) {
  return row.facts?.filter((f) => f.key?.startsWith("ai-") && f.scope?.startsWith("AI原典精読")) ?? [];
}

// Count only facts exposed in the current authenticated feed. A re-cut of the
// same document is not another company, nor is a PDF text extraction a read.
export function coverage(rows: Entry[]) {
  let companies = 0, other = 0, reports = 0, pages = 0, unknown = 0;
  for (const row of rows) {
    const facts = aiReads(row);
    if (facts.length) companies++;
    else if (row.facts?.length) other++;
    for (const f of facts) {
      reports++;
      const n = Number(f.scope.match(/^AI原典精読 (\d+)ページ/)?.[1]);
      if (n >= 1 && n <= 80) pages += n;
      else unknown++;
    }
  }
  return { companies, other, reports, pages, unknown, waiting: rows.length - companies - other };
}

export function newest(facts: Fact[]) {
  const date = (f: Fact) => f.sources.reduce((d, s) => s.date > d ? s.date : d, "");
  return facts.reduce<Fact | undefined>((best, f) => !best || date(f) > date(best) ? f : best, undefined);
}

export function matchedFact(row: Entry, tab: string) {
  if (tab === "AI精読あり") return newest(aiReads(row));
  return newest(row.facts?.filter((f) => f.axis === tab) ?? []);
}
