import { parseArgs } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { hypothesis, validate, challenge, type Version } from "../lib/discovery/research";
import { rule } from "../lib/discovery/math";
import { evaluate, type Tape, type Picked } from "../lib/discovery/evaluate";
import { bridge } from "../lib/discovery/bridge";

const { values: v } = parseArgs({
  options: {
    mode: { type: "string", default: "audit" },
    input: { type: "string" },
    ticker: { type: "string" },
    "as-of": { type: "string" },
    limit: { type: "string" },
    resume: { type: "string" },
    "dry-run": { type: "boolean" },
  },
});
const mode = v.mode!,
  dry = v["dry-run"] || mode === "replay" || mode === "audit";
if (!["audit", "backfill", "delta", "evaluate", "replay"].includes(mode)) throw Error("未知のモード");
if (process.env.DISCOVERY_DISABLED === "1") throw Error("停止中");
const symbols = v.ticker?.split(",").map((t) => t.toUpperCase());
if (symbols?.some((t) => !/^[A-Z0-9]{4}$/.test(t))) throw Error("ticker");
const limit = Number(v.limit ?? 100000);
if (!Number.isSafeInteger(limit) || limit < 1) throw Error("limit");
const id = v.resume ?? randomUUID();
if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("resume ID");
const folder = "scratch/discovery/" + (dry ? "offline" : "manual"),
  log = folder + "/" + id + ".jsonl";
mkdirSync(folder, { recursive: true });
const history = existsSync(log)
  ? readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  : [];
if (v.resume && !history.length) throw Error("指定された実行履歴がありません");
const save = (r: object) => appendFileSync(log, JSON.stringify(r) + "\n", { flush: true });
const asOf = v["as-of"] ?? history[0]?.asOf ?? new Date().toISOString();
if (!Number.isFinite(Date.parse(asOf)) || Date.parse(asOf) > Date.now()) throw Error("基準時刻が不正です");
const content = v.input ? readFileSync(v.input, "utf8").replace(/^\uFEFF/, "") : null;
const signature = createHash("sha256")
  .update(JSON.stringify([mode, symbols, asOf, content, rule]))
  .digest("hex");
if (history.length && history[0].signature !== signature) throw Error("入力または設定が異なります");
if (!history.length) save({ id, signature, mode, asOf, dry });
console.log({ id, mode, asOf, dry });
if (!dry) {
  if (content || v["as-of"] || v.limit) throw Error("履歴入力・時点・件数指定は --dry-run でのみ利用可能");
  if (!process.env.PGSERVICE || !process.env.DISCOVERY_DB_NAME)
    throw Error("書込みには対象DBを確認した実行側のPGSERVICEとDISCOVERY_DB_NAMEが必要です");
  if (!history.some((h) => h.committed)) {
    const args = symbols ? "array['" + symbols.join("','") + "']" : "null";
    const sql =
      "select cv_discovery.run('" +
      mode +
      "'," +
      args +
      ") as rid where current_database()=:'target' \\gset\n" +
      "select id from public.discovery_runs where id=:'rid' and state='ok' and cv_discovery.capture_basis()>=0;";
    const run = spawnSync(
      "psql",
      ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "target=" + process.env.DISCOVERY_DB_NAME],
      { input: sql, encoding: "utf8" },
    );
    const rid = run.stdout?.trim();
    if (run.status !== 0 || !rid || !/^[a-f0-9-]{36}$/.test(rid))
      throw Error("DB実行を確認できません。台帳を再照合してください");
    save({ committed: rid });
    console.log("本番実行ID", rid, "discovery_runs で結果確認");
  }
} else {
  if (!content) throw Error("正規の discovery_versions JSON を --input で指定してください");
  const input = JSON.parse(content) as Version[] | { versions: Version[]; tape?: Tape; picks?: Picked[] };
  const versions = Array.isArray(input) ? input : input.versions;
  const latest = new Map<string, Version>();
  for (const row of versions) {
    if (!(Date.parse(row.frozen) <= Date.parse(asOf)) || (symbols && !symbols.includes(row.ticker))) continue;
    if (row.id > (latest.get(row.ticker)?.id ?? -1)) latest.set(row.ticker, row);
  }
  const pending = [...latest.values()].filter((r) => !history.some((h) => h.done === r.id));
  for (const row of pending.slice(0, limit)) {
    if (
      row.body.facts?.some(
        (f) =>
          f.ticker !== row.ticker ||
          !validate(f, new Date(Date.parse(asOf) + 32400000).toISOString().slice(0, 10)),
      )
    ) {
      save({ done: row.id, status: "隔離", ticker: row.ticker });
      continue;
    }
    const h = hypothesis(row);
    if (!history.some((r) => r.initial === row.id))
      save({ initial: row.id, ticker: row.ticker, hypothesis: h, sensitivity: bridge(row.body, row.body.basis) });
    const review = challenge(
      row,
      [...latest.values()]
        .filter(
          (p) =>
            p.ticker !== row.ticker &&
            p.body.sector === row.body.sector &&
            p.body.universe_date === row.body.universe_date,
        )
        .map((p) => p.body.per ?? 0)
        .filter((n) => n > 0),
    );
    save({
      done: row.id,
      ticker: row.ticker,
      stage: row.stage,
      review,
      checks: row.audit,
      reviewOn: row.review_on,
    });
  }
  if (mode === "evaluate" && !history.some((h) => h.evaluated)) {
    const tape = !Array.isArray(input) && input.tape;
    if (tape && input.picks) {
      const cutoff = new Date(Date.parse(asOf) + 32400000).toISOString().slice(0, 10);
      save({
        evaluated: true,
        result: evaluate({ ...tape, days: tape.days.filter((day) => day < cutoff) }, input.picks),
      });
    } else save({ evaluated: true, status: "共通営業日・始値・終値・対照不足" });
  }
  console.log({
    total: latest.size,
    processed: Math.min(limit, pending.length),
    remaining: Math.max(0, pending.length - limit),
    log,
  });
}
