import { enrich, type Analysis, type Offer } from "./signals";
export type Category = "individual" | "activist" | "other";
export type Investor = {
  category?: Category;
  priority?: "S" | "A" | "B" | null;
  group_id?: string | null;
  is_group?: boolean;
  target?: string;
  display?: string;
  id: string;
  name: string;
  code: string | null;
  aliases: string[];
  status: "active" | "paused" | "deleted";
};
export type Period = { id: string; since: string; until_at: string | null; identity_data: Investor };
export type Meta = {
  doc: string;
  submitted: string;
  type: string;
  form: string;
  title: string;
  end?: string;
  parent?: string;
  predecessor?: string;
  issuer?: string;
  filer?: string;
  security?: string;
  hidden: boolean;
  csv: boolean;
  xbrl: boolean;
  modified?: string;
  historical?: boolean;
};
export type Holding = {
  name: string;
  code?: string;
  pct: string | null;
  shares?: string;
  rank?: number;
  reported?: string;
  purpose?: string;
  proposal?: string;
};
export type Table = {
  kind: "major" | "large" | "change";
  date?: string;
  class: string;
  complete: boolean;
  rows: Holding[];
  composition?: string;
  reportingCode?: string;
  total?: string;
  reason?: string;
  security?: string;
};
type Match = Holding & { method: "氏名一致" | "EDINETコード一致" };
export type Snapshot = Omit<Table, "rows"> & { matches: Record<string, Match>; checked: string[] };
export type Filing = { meta: Meta; snapshot: Snapshot | null };
export type Card = Analysis & {
  doc: string;
  title: string;
  date?: string;
  investor: string;
  period: string;
  name: string;
  class: string;
  kind: Table["kind"];
  label: string;
  method: Match["method"];
  rank?: number;
  shares?: string;
  pct: string | null;
  previous?: string;
  basis?: string;
  parent?: string;
  before?: string | null;
  total?: string;
  reason?: string;
};
export type FeedItem = {
  id: string;
  ticker: string;
  company: string;
  submitted: string;
  detected: string;
  payload: Card;
  is_read: boolean;
  is_starred: boolean;
};

export const normalize = (s: string) => s.normalize("NFKC").replace(/\s/gu, "");
export const dayJst = (ms: number) => new Date(ms + 32400000).toISOString().slice(0, 10);
export const pdfUrl = (doc: string) =>
  /^S[A-Z0-9]{7}$/.test(doc)
    ? "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/" + doc + ".pdf"
    : undefined;

export function identify(person: Investor, holding: Holding): Match["method"] | undefined {
  if (person.code && holding.code) return person.code === holding.code ? "EDINETコード一致" : undefined;
  if ([person.name, ...person.aliases].some((name) => normalize(name) === normalize(holding.name)))
    return "氏名一致";
}

// Do not persist the remainder of the register or any address from the filing.
export function capture({ rows, ...table }: Table, periods: Period[]): Snapshot {
  const matches: Snapshot["matches"] = {};
  const checked: string[] = [];
  for (const { identity_data: person } of periods) {
    const found = rows
      .flatMap((row) => {
        const method = identify(person, row);
        return method ? [{ ...row, method }] : [];
      })
      .sort((a, b) => Number(!!b.code) - Number(!!a.code));
    if (found.some((h) => h.pct !== found[0].pct && !!h.code === !!found[0].code)) throw Error("ambiguous");
    checked.push(person.id);
    if (found.length) matches[person.id] = found[0];
  }
  return { ...table, checked, matches };
}

export function activeAt(periods: Period[], submitted: string) {
  const ms = Math.floor(Date.parse(submitted) / 60000) * 60000;
  return periods.filter((p) => Date.parse(p.since) <= ms && (!p.until_at || ms < Date.parse(p.until_at)));
}
export function points(current: string, previous: string) {
  const places = Math.max(2, ...[current, previous].map((s) => s.split(".")[1]?.length ?? 0));
  const units = (s: string) => BigInt(s.split(".")[0] + (s.split(".")[1] ?? "").padEnd(places, "0"));
  const delta = units(current) - units(previous);
  const digits = String(delta < 0 ? -delta : delta).padStart(places + 1, "0");
  return (
    (delta > 0 ? "＋" : delta < 0 ? "−" : "") + digits.slice(0, -places) + "." + digits.slice(-places) + "pt"
  );
}

export type Version = { root: Meta; latest: Meta; table: Snapshot };
function patch(old: Snapshot, change: Snapshot): Snapshot {
  const matches = { ...old.matches };
  for (const id of change.checked) {
    if (change.matches[id]) {
      const update = change.matches[id];
      matches[id] = {
        ...matches[id],
        ...Object.fromEntries(Object.entries(update).filter(([, v]) => v != null)),
      } as Match;
    } else if (change.complete) delete matches[id];
  }
  return {
    ...old,
    ...Object.fromEntries(Object.entries(change).filter(([, v]) => v != null)),
    kind: old.kind,
    date: change.date ?? old.date,
    matches,
    checked: [...new Set([...old.checked, ...change.checked])],
    complete: old.complete || change.complete,
  };
}

// Rebuild one issuer in submission order. A correction updates a version, not a new reporting period.
export function derive(filings: Filing[], periods: Period[], offers: Offer[] = [], days = 245): Card[] {
  const versions = new Map<string, Version>();
  const roots = new Map<string, Version>();
  const history: { version: Version; before?: Snapshot }[] = [];
  const ordered = filings
    .filter((f) => !f.meta.hidden && f.snapshot)
    .sort(
      (a, b) =>
        Date.parse(a.meta.submitted) - Date.parse(b.meta.submitted) || a.meta.doc.localeCompare(b.meta.doc),
    );
  for (const { meta, snapshot } of ordered) {
    const parent = meta.parent ? versions.get(meta.parent) : undefined;
    if (meta.parent && !parent) continue;
    const root = parent?.root ?? meta;
    const before = roots.get(root.doc)?.table;
    if (before && before.class !== snapshot!.class) continue;
    const table = before ? patch(before, snapshot!) : snapshot!;
    const version = { root, latest: meta, table };
    versions.set(meta.doc, version);
    roots.set(root.doc, version);
    history.push({ version, before });
  }
  const cards: Card[] = [];
  for (const {
    version: { root, latest, table },
    before,
  } of history) {
    if (latest.historical) continue;
    const major = table.kind === "major";
    const candidates = [...roots.values()]
      .filter(
        (v) =>
          v.root.doc !== root.doc &&
          v.table.class === table.class &&
          major === (v.table.kind === "major") &&
          (major
            ? !!table.date && !!v.table.date && v.table.date < table.date
            : Date.parse(v.root.submitted) < Date.parse(root.submitted) &&
              (!table.date || !v.table.date || v.table.date <= table.date)),
      )
      .sort((a, b) =>
        major
          ? b.table.date!.localeCompare(a.table.date!)
          : (b.table.date ?? "").localeCompare(a.table.date ?? "") ||
            Date.parse(b.root.submitted) - Date.parse(a.root.submitted),
      );
    for (const p of activeAt(periods, latest.submitted)) {
      const { id, name } = p.identity_data;
      const now = table.matches[id];
      if (!table.checked.includes(id)) continue;
      if (
        before &&
        JSON.stringify(before.matches[id]) === JSON.stringify(now) &&
        before.date === table.date &&
        before.total === table.total &&
        before.reason === table.reason
      )
        continue;
      let prior: Version | undefined = major ? candidates[0] : candidates.find((v) => !!v.table.matches[id]);
      // Gaps longer than one reporting half, or an intervening failed filing, cannot establish absence.
      if (
        major &&
        prior &&
        (Date.parse(table.date!) - Date.parse(prior.table.date!) > 200 * 86400000 ||
          filings.some(
            (f) =>
              !f.meta.hidden &&
              !f.snapshot &&
              f.meta.end &&
              f.meta.end > prior!.table.date! &&
              f.meta.end < table.date!,
          ))
      )
        prior = undefined;
      const old = prior?.table.matches[id];
      const removedByCorrection = major && before?.matches[id] && table.complete && !now;
      if (!now && !(major && table.complete && old) && !removedByCorrection) continue;
      const fresh = prior?.table.complete && prior.table.checked.includes(id) && !old;
      const label = major
        ? !now
          ? "大株主欄から外れる"
          : fresh
            ? "大株主新登場"
            : "大株主掲載"
        : table.kind === "change"
          ? "変更報告"
          : "大量保有報告";
      cards.push({
        doc: latest.doc,
        title: latest.title,
        investor: id,
        period: p.id,
        name,
        class: table.class,
        kind: table.kind,
        date: table.date,
        method: (now ?? old ?? before!.matches[id]).method,
        label,
        rank: now?.rank,
        shares: now?.shares,
        pct: now?.pct ?? null,
        previous: now?.reported ?? old?.pct ?? undefined,
        basis: now?.reported != null ? "原文の直前報告" : prior?.latest.doc,
        parent: latest.parent,
        before: before?.matches[id]?.pct,
        total: table.total,
        reason: table.reason,
      });
    }
  }
  return enrich(cards, history, periods, offers, days);
}
