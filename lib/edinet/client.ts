import { get } from "node:https";
import { extract, unpack } from "./extract";
import type { Meta, Table } from "./model";

export class SourceError extends Error {
  constructor(
    public kind: "auth" | "rate" | "network" | "invalid" | "review" | "issuer" | "parent" | "timeout",
  ) {
    super(kind);
  }
}
type Transport = (url: URL) => Promise<Buffer>;
// Bypass Next's URL logging/cache. Do not propagate transport exceptions or redirect with a key.
const download: Transport = (url) =>
  new Promise((resolve, reject) => {
    const req = get(url, { signal: AbortSignal.timeout(12000) }, (response) => {
      const status = response.statusCode;
      if (status !== 200) {
        reject(
          new SourceError(status === 401 || status === 403 ? "auth" : status === 429 ? "rate" : "network"),
        );
        response.destroy();
        return;
      }
      let n = 0;
      const chunks: Buffer[] = [];
      response.on("data", (b: Buffer) => {
        if ((n += b.length) > 40 * 1024 * 1024) {
          response.destroy();
          reject(new SourceError("invalid"));
        } else chunks.push(b);
      });
      response.on("error", () => reject(new SourceError("network")));
      response.on("end", () => resolve(Buffer.concat(chunks)));
    });
    req.on("error", () => reject(new SourceError("network")));
  });

export function metadata(r: Record<string, string>): Meta {
  if (!/^S[A-Z0-9]{7}$/.test(r.docID) || !/^\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?$/.test(r.submitDateTime))
    throw new SourceError("invalid");
  return {
    doc: r.docID,
    submitted: new Date(r.submitDateTime.replace(" ", "T") + "+09:00").toISOString(),
    type: r.docTypeCode,
    form: r.formCode,
    title: r.docDescription?.slice(0, 160) ?? "",
    end: r.periodEnd || undefined,
    // Regular change reports also carry parentDocID. Only amendment types
    // patch another filing. A 350 must publish even without its predecessor.
    parent: ["130", "170", "360"].includes(r.docTypeCode) ? r.parentDocID || undefined : undefined,
    predecessor: r.docTypeCode === "350" ? r.parentDocID || undefined : undefined,
    issuer: /^3/.test(r.docTypeCode) ? r.issuerEdinetCode : r.edinetCode,
    filer: r.edinetCode,
    security: /^3/.test(r.docTypeCode) ? undefined : r.secCode,
    hidden: r.withdrawalStatus !== "0" || !["0", "3"].includes(r.disclosureStatus) || r.legalStatus === "0",
    csv: r.csvFlag === "1",
    xbrl: r.xbrlFlag === "1",
    modified: r.opeDateTime || undefined,
  };
}
export class EdinetClient {
  private last = 0;
  constructor(
    private readonly key = process.env.EDINET_API_KEY,
    private readonly transport = download,
    private readonly interval = 1100,
    private readonly deadline = Infinity,
  ) {}
  private async request(path: string, params: Record<string, string>) {
    if (!this.key) throw new SourceError("auth");
    if (Date.now() + 13000 > this.deadline) throw new SourceError("timeout");
    const url = new URL("https://api.edinet-fsa.go.jp/api/v2/" + path);
    url.search = new URLSearchParams({ ...params, "Subscription-Key": this.key }).toString();
    const wait = this.last + this.interval - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.last = Date.now();
    try {
      const bytes = await this.transport(url);
      if (path !== "documents.json" && bytes.readUInt16BE(0) === 0x504b) return bytes;
      const data = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
      const status = String(data.metadata?.status ?? data.statusCode);
      if (["401", "403"].includes(status)) throw new SourceError("auth");
      if (status === "429") throw new SourceError("rate");
      if (path !== "documents.json" || status !== "200") throw new SourceError("invalid");
      return bytes;
    } catch (e) {
      throw e instanceof SourceError ? e : new SourceError("network");
    }
  }
  async list(date: string): Promise<Meta[]> {
    const b = await this.request("documents.json", { date, type: "2" });
    const { results, metadata: info } = JSON.parse(b.toString().replace(/^\uFEFF/, ""));
    if (!Array.isArray(results) || Number(info.resultset?.count) !== results.length)
      throw new SourceError("invalid");
    const docs = new Map<string, Meta>();
    for (const r of results) {
      if (!["120", "130", "160", "170", "350", "360"].includes(r.docTypeCode)) continue;
      const item = metadata(r);
      docs.set(item.doc, item);
    }
    return [...docs.values()];
  }
  async table(meta: Meta, format?: "1" | "5"): Promise<Table> {
    if (!/^S[A-Z0-9]{7}$/.test(meta.doc)) throw new SourceError("invalid");
    let partial: Table | undefined;
    for (const type of format ? [format] : [...(meta.xbrl ? ["1"] : []), ...(meta.csv ? ["5"] : [])]) {
      const bytes = await this.request("documents/" + meta.doc, { type });
      try {
        const table = extract(await unpack(bytes, type === "5"), meta);
        if (table.rows.every((row) => row.pct !== null)) return table;
        partial ??= table;
      } catch {
        /* another advertised representation may still be usable */
      }
    }
    if (partial) return partial;
    throw new SourceError("review");
  }
}
