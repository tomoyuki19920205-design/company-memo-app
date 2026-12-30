import { EdinetClient, SourceError } from "../lib/edinet/client";
import { capture, derive, identify, points } from "../lib/edinet/model";

// Read-only probe. No database client, webhook or raw document output.
async function main() {
  const api = new EdinetClient();
  const person = { id: "probe", name: "片山晃", code: "E31109", aliases: [], status: "active" as const };
  for (const [day, id] of [
    ["2026-11-11", "S100ZEGG"],
    ["2026-11-09", "S100ZDKF"],
  ]) {
    const meta = (await api.list(day)).find((d) => d.doc === id);
    if (!meta || meta.hidden) throw Error("unavailable");
    console.log(id, meta.submitted, meta.type, meta.form, meta.issuer, meta.security, meta.end);
    if (!meta.xbrl || !meta.csv) throw Error("representation missing");
    for (const format of ["1", "5"] as const) {
      if (format === "1" ? !meta.xbrl : !meta.csv) continue;
      try {
        const table = await api.table(meta, format);
        const periods = [{ id: "check", identity_data: person, since: meta.submitted, until_at: null }];
        const cards = derive([{ meta, snapshot: capture(table, periods) }], periods);
        if (cards.length !== 1 || cards[0].parent || cards[0].kind !== table.kind) throw Error("card");
        const row = table.rows.find((row) => identify(person, row));
        console.log(
          id,
          format,
          table.kind,
          table.date,
          table.security,
          table.complete,
          table.rows.length,
          row && [identify(person, row), row.rank, row.shares, row.reported, row.pct],
        );
        if (
          !row ||
          (id === "S100ZEGG"
            ? table.date !== "2026-09-30" ||
              meta.security !== "79660" ||
              row.pct !== "3.33" ||
              row.rank !== 3 ||
              row.shares !== "2000000"
            : table.date !== "2026-11-04" ||
              table.security !== "4461" ||
              row.shares !== "1463900" ||
              row.code !== person.code ||
              row.pct !== "13.70" ||
              row.reported !== "11.93" ||
              points(row.pct, row.reported) !== "＋1.77pt")
        )
          process.exitCode = 1;
      } catch (e) {
        if (e instanceof SourceError && e.kind === "auth") throw e;
        console.error(id, format, e instanceof SourceError ? e.kind : "failed");
        process.exitCode = 1;
      }
    }
  }
}
main().catch((e) => {
  console.error(e instanceof SourceError ? e.kind : "unavailable");
  process.exitCode = 1;
});
