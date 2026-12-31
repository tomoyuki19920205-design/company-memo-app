import { createHash } from "node:crypto";
import { SaxesParser } from "saxes";
import { Parser } from "htmlparser2";
import { crc32 } from "node:zlib";
import { fromBufferPromise } from "yauzl";
import { normalize, type Meta, type Holding, type Table } from "./model";

export type Fact = {
  key: string;
  context: string;
  value: string;
  unit?: string;
  date?: string;
  member?: string;
};
const local = (s: string) => s.split(":").pop()!;
const tidy = (s: string) => normalize(s).replace(/,/g, "");
const dateOf = (s: string) =>
  normalize(s).replace(
    /^(\d{4})年(\d{1,2})月(\d{1,2})日.*$/,
    (_, y, m, d) => y + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0"),
  );
const validDate = (s?: string) =>
  !!s &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().startsWith(s);
const relevant =
  /^(NameMajorShareholders|ShareholdingRatio|NumberOfSharesHeld|MajorShareholdersTextBlock|DateWhenFilingRequirementAroseCoverPage|SecurityCodeOfIssuer|Name|TotalNumberOfStocksEtcHeld|HoldingRatioOfShareCertificatesEtc(?:PerLastReport)?|ReasonForFilingChangeReportCoverPage|PurposeOfHolding|ActOfMakingImportantProposalEtc|NameCoverPage|DocumentTitleCoverPage)$/;
export function xbrl(xml: string): Fact[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error("xml");
  const sax = new SaxesParser();
  const contexts = new Map<string, { date?: string; member?: string }>();
  const units = new Map<string, string>();
  const raw: Fact[] = [];
  let ctx = "",
    unit = "",
    text = "",
    depth = 0;
  sax.on("opentag", (t) => {
    if (++depth > 100) throw Error("depth");
    text = "";
    if (local(t.name) === "context") ctx = t.attributes.id;
    if (local(t.name) === "unit") unit = t.attributes.id;
  });
  sax.on("text", (s) => (text += s));
  sax.on("cdata", (s) => (text += s));
  sax.on("closetag", (t) => {
    depth--;
    const key = local(t.name),
      value = text.trim(),
      a = t.attributes;
    if (ctx && ["instant", "endDate", "explicitMember"].includes(key)) {
      const data = contexts.get(ctx) ?? {};
      if (key === "explicitMember") data.member = (data.member ?? "") + " " + local(value);
      else data.date = value;
      contexts.set(ctx, data);
    }
    if (key === "context") ctx = "";
    if (key === "measure" && unit) units.set(unit, local(value));
    if (key === "unit") unit = "";
    if (
      a.contextRef &&
      relevant.test(key) &&
      /^(jpcrp_cor|jplvh_cor):/.test(t.name) &&
      a["xsi:nil"] !== "true"
    )
      raw.push({ key, context: a.contextRef, value, unit: a.unitRef });
    text = "";
  });
  sax.write(xml).close();
  return raw.map((f) => ({ ...f, ...contexts.get(f.context), unit: units.get(f.unit ?? "") }));
}

// EDINET type 5 is UTF-16LE tab-separated, including quoted multiline text blocks.
export function csvFacts(tsv: string): Fact[] {
  const result: Fact[] = [];
  let row: string[] = [],
    cell = "",
    quoted = false,
    header: string[] = [];
  for (let i = 0; i <= tsv.length; i++) {
    const c = tsv[i] ?? "\n";
    if (c === '"') {
      if (quoted && tsv[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === "\t" || c === "\n")) {
      row.push(cell.replace(/\r$/, ""));
      cell = "";
      if (c === "\t") continue;
      if (!header.length) header = row.map((x) => x.replace(/^\uFEFF/, ""));
      else if (/^(jpcrp_cor|jplvh_cor):/.test(row[0])) {
        const key = local(row[0]);
        const field = (name: string) => row[header.indexOf(name)]?.trim() ?? "";
        if (relevant.test(key) && field("コンテキストID"))
          result.push({
            key,
            context: field("コンテキストID"),
            unit: local(field("単位") || field("ユニットID")),
            value: field("値"),
          });
      }
      row = [];
    } else cell += c;
  }
  if (quoted || !header.includes("値")) throw Error("csv");
  return result;
}

export function percent(value: string, unit: string | undefined): string | null {
  const digits = tidy(value).replace(/%$/, "");
  if (!/^\d{1,3}(\.\d{1,10})?$/.test(digits)) return null;
  if (!unit || !/^(pure|純数|割合|%|パーセント)$/i.test(unit)) return null;
  const [integer, fraction = ""] = digits.split(".");
  const all = integer + fraction.padEnd(4, "0");
  const n = integer.length + (/^(%|パーセント)$/.test(unit) ? 0 : 2);
  return String(Number(all.slice(0, n))) + "." + all.slice(n).replace(/0+$/, "").padEnd(2, "0");
}
function shares(value: string, unit?: string) {
  const count = tidy(value);
  const multiplier =
    unit && /千株/.test(unit)
      ? 1000
      : unit && /百株/.test(unit)
        ? 100
        : unit && /^(shares|株|株式|株・口)$/i.test(unit)
          ? 1
          : 0;
  return multiplier && /^\d{1,16}$/.test(count) ? String(BigInt(count) * BigInt(multiplier)) : undefined;
}

// Parse only the register in the dedicated text block. Never inspect notes or subsequent tables.
export function register(html: string): Holding[] {
  const rows: string[][] = [];
  let depth = 0,
    finished = false,
    cell = false,
    line: string[] = [],
    value = "",
    pre = "";
  const parser = new Parser({
    onopentag(tag) {
      if (finished) return;
      if (tag === "table") depth++;
      if (depth !== 1) return;
      if (tag === "tr") line = [];
      if (tag === "th" || tag === "td") {
        cell = true;
        value = "";
      }
    },
    ontext(s) {
      if (!finished && depth === 0) pre += s;
      if (cell && depth === 1) value += s;
    },
    onclosetag(tag) {
      if (finished) return;
      if (tag === "table" && --depth === 0) finished = true;
      if (depth !== 1) return;
      if (tag === "th" || tag === "td") {
        line.push(normalize(value));
        cell = false;
      }
      if (tag === "tr") rows.push(line);
    },
  });
  parser.end(html);
  if (/注記|大量保有|前事業年度|前期|前年/.test(pre)) return [];
  const header = rows.shift() ?? [];
  const n = header.findIndex((s) => /氏名|名称/.test(s)),
    q = header.findIndex((s) => /所有株式数|所有株数/.test(s) && !s.includes("割合"));
  const r = header.findIndex((s) => s.includes("割合") && s.includes("%"));
  if (n < 0 || r < 0 || q < 0 || header.some((s) => /前期|前年|議決権/.test(s))) return [];
  const unit = header[q].match(/(千株|百株|株|単元)\)?$/)?.[1];
  const result: Holding[] = [];
  for (const row of rows) {
    if (/^(計|合計)$/.test(row[n])) return result;
    if (row.length !== header.length || !row[n] || /注記|大量保有/.test(row[n])) return [];
    result.push({ name: row[n], pct: percent(row[r], "%"), shares: shares(row[q], unit) });
  }
  return [];
}

export function extract(facts: Fact[], meta: Meta): Table {
  const major = /^(120|130|160|170)$/.test(meta.type);
  const groups = new Map<string, Map<string, Fact>>();
  for (const f of facts) {
    if (/Prior|Previous|VotingRights|BeforeCorrection/i.test(f.context + " " + f.member)) continue;
    const g = groups.get(f.context) ?? new Map<string, Fact>();
    if (g.has(f.key) && g.get(f.key)?.value !== f.value) throw Error("conflict");
    g.set(f.key, f);
    groups.set(f.context, g);
  }
  const get = (key: string) => [...groups.values()].find((g) => g.has(key))?.get(key)?.value;
  const rows: Holding[] = [];
  const shareClasses = new Set<string>();
  let total: string | undefined;
  const registerDates = new Set(
    facts
      .filter(
        (f) => f.key === "NameMajorShareholders" && /^(Current|Interim)/.test(f.context) && validDate(f.date),
      )
      .map((f) => f.date!),
  );
  if (registerDates.size > 1) throw Error("date");
  const printed = normalize(get("MajorShareholdersTextBlock") ?? "").match(
    /(\d{4}年\d{1,2}月\d{1,2}日)現在/,
  )?.[1];
  const date = major
    ? ([...registerDates][0] ?? (printed ? dateOf(printed) : meta.type === "120" ? meta.end : undefined))
    : dateOf(get("DateWhenFilingRequirementAroseCoverPage") ?? "");
  if (!validDate(date) && !meta.parent) throw Error("date");
  let block: Holding[] = [];
  for (const [ctx, g] of groups) {
    const name = g.get(major ? "NameMajorShareholders" : "Name");
    const member = ctx + " " + (name?.member ?? "");
    const ratio = g.get(major ? "ShareholdingRatio" : "HoldingRatioOfShareCertificatesEtc");
    const pct = ratio ? percent(ratio.value, ratio.unit) : null;
    if (major && g.has("MajorShareholdersTextBlock") && /^(Current|Interim|FilingDate)/.test(ctx))
      block = register(g.get("MajorShareholdersTextBlock")!.value);
    if (!name?.value) {
      if (!major && pct && /^FilingDateInstant$|^CurrentYearInstant$/.test(ctx)) total = pct;
      continue;
    }
    if (
      major &&
      ((name.date && date && name.date !== date) || (!name.date && !/^(Current|Interim)/.test(ctx)))
    )
      continue;
    const amount = g.get(major ? "NumberOfSharesHeld" : "TotalNumberOfStocksEtcHeld");
    const previous = g.get("HoldingRatioOfShareCertificatesEtcPerLastReport");
    const rank = member.match(/No(\d+)MajorShareholdersMember/);
    const holder: Holding = {
      name: name.value,
      pct,
      shares: amount ? shares(amount.value, amount.unit) : undefined,
    };
    if (major) {
      if (!rank && !member.includes("MajorShareholdersMember")) continue;
      const dimensions = (name.member ?? ctx)
        .split(/[ _]+/)
        .filter(
          (x) => /Member$/.test(x) && !x.includes("MajorShareholdersMember") && x !== "NonConsolidatedMember",
        );
      shareClasses.add(dimensions.join("/") || "株式");
      if (rank) holder.rank = Number(rank[1]);
    } else {
      const excerpt = (key: string) => {
        const raw = g.get(key)?.value;
        if (!raw || /[<>〒@]|電話|住所|連絡先|\d{2,4}[-ー]\d{2,4}[-ー]\d{4}/.test(raw.normalize("NFKC")))
          return;
        return raw.slice(0, 1200);
      };
      holder.purpose = excerpt("PurposeOfHolding");
      holder.proposal = excerpt("ActOfMakingImportantProposalEtc");
      if (previous) holder.reported = percent(previous.value, previous.unit) ?? undefined;
      // Codes in the document list identify the filer, never all joint holders.
      if (
        meta.filer &&
        !/JointHolder/.test(member) &&
        (/FilerLargeVolumeHolder1Member/.test(member) ||
          (!/LargeVolumeHolder\d+Member/.test(member) &&
            normalize(get("NameCoverPage") ?? "") === normalize(name.value)))
      )
        holder.code = meta.filer;
    }
    rows.push(holder);
  }
  // Do not collapse two separate share classes into one register.
  if (shareClasses.size > 1) throw Error("multiple classes");
  if (major && block.length && (!shareClasses.size || shareClasses.has("株式"))) {
    for (const row of block) {
      const match = rows.find((x) => normalize(x.name) === normalize(row.name));
      if (!match) rows.push(row);
      else {
        match.shares ??= row.shares;
        match.pct ??= row.pct;
      }
    }
  }
  if (!rows.length) throw Error("empty");
  const reason = get("ReasonForFilingChangeReportCoverPage");
  const change =
    /^(010002|020002|030002)$/.test(meta.form) ||
    /変更報告/.test(meta.title + (get("DocumentTitleCoverPage") ?? ""));
  const totalFact = major
    ? facts.find((f) => f.key === "NumberOfSharesHeld" && /^(Interim|CurrentYear)Instant$/.test(f.context))
    : undefined;
  const sum = rows.every((r) => r.shares)
    ? rows.reduce((a, r) => a + BigInt(r.shares!), BigInt(0))
    : undefined;
  const complete =
    major &&
    ((block.length > 0 && block.length === rows.length) ||
      (!!totalFact &&
        sum !== undefined &&
        sum > 0 &&
        String(sum) === shares(totalFact.value, totalFact.unit)));
  return {
    kind: major ? "major" : change ? "change" : "large",
    class: major ? ([...shareClasses][0] ?? "株式") : "株券等",
    rows,
    complete,
    date: validDate(date) ? date : undefined,
    security: get("SecurityCodeOfIssuer")?.normalize("NFKC"),
    total,
    reportingCode: major ? undefined : meta.filer,
    // Keep an opaque composition fingerprint, never the unmonitored register.
    composition:
      !major && rows.length > 1 && total != null
        ? createHash("sha256")
            .update(JSON.stringify(rows.map((r) => normalize(r.name)).sort()))
            .digest("hex")
        : undefined,
    reason:
      reason && !/〒|@|電話|住所|連絡先|\d{2,4}[-ー]\d{2,4}[-ー]\d{4}/.test(reason)
        ? reason.slice(0, 180)
        : undefined,
  };
}

export async function unpack(bytes: Buffer, csv: boolean): Promise<Fact[]> {
  const zip = await fromBufferPromise(bytes, {
    lazyEntries: true,
    strictFileNames: true,
    validateEntrySizes: true,
  });
  let count = 0,
    expanded = 0;
  const facts: Fact[] = [];
  try {
    for await (const entry of zip.eachEntry()) {
      const path = entry.fileName;
      if (
        ++count > 1800 ||
        (expanded += entry.uncompressedSize) > 128 * 1024 * 1024 ||
        /(^\/|:|\\|(^|\/)\.\.(\/|$)|\0)/.test(path) ||
        entry.isEncrypted()
      )
        throw Error("archive");
      if (
        !(
          csv ? /^XBRL_TO_CSV\/(?:jpcrp|jplvh).*\.csv$/i : /^XBRL\/PublicDoc\/(?:jpcrp|jplvh).*\.xbrl$/i
        ).test(path)
      )
        continue;
      if (entry.uncompressedSize > 32 * 1024 * 1024) throw Error("size");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        if ((size += chunk.length) > entry.uncompressedSize) throw Error("size");
        chunks.push(chunk);
      }
      const b = Buffer.concat(chunks);
      if (crc32(b) !== entry.crc32) throw Error("crc");
      facts.push(...(csv ? csvFacts(b.toString("utf16le")) : xbrl(b.toString("utf8"))));
    }
  } finally {
    zip.close();
  }
  if (!facts.length) throw Error("empty");
  return facts;
}
