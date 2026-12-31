import { offersFrom, reviseTob, type Disclosure } from "./tob";
import type { Offer } from "./signals";
import type { Card } from "./model";
import { randomUUID } from "node:crypto";
import { EdinetClient, SourceError } from "./client";
import {
  activeAt,
  capture,
  dayJst,
  derive,
  type Filing,
  type Meta,
  type Period,
  type Snapshot,
} from "./model";
import { database, permission, scan } from "./server";

type Db = ReturnType<typeof database>;
type Document = Filing & { ticker: string | null; attempts: number; state: string };
type Company = { ticker_code: string; edinet_code: string | null };
const DAY = 86400000;
const shift = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
export function nextDays(today: string, start: string, cursor: string | null) {
  const next = cursor ? shift(cursor, 1) : start;
  return [...new Set([today, shift(today, -1), ...(next < today ? [next] : [])])].filter((d) => d >= start);
}
export const backoff = (attempt: number) => Math.min(86400, 60 * 2 ** Math.min(12, attempt));
export function resolveCompany(companies: Company[], meta: Meta, body?: string) {
  const code = (body || meta.security || "").trim().toUpperCase();
  const ticker = code.length === 5 && code.endsWith("0") ? code.slice(0, 4) : code;
  const byId = meta.issuer && companies.filter((c) => c.edinet_code === meta.issuer);
  const match = ticker
    ? companies.find((c) => c.ticker_code === ticker)
    : byId && byId.length === 1
      ? byId[0]
      : undefined;
  if (
    !match ||
    !/^[0-9][0-9A-Z]{3}$/.test(match.ticker_code) ||
    (meta.issuer && match.edinet_code && meta.issuer !== match.edinet_code) ||
    (byId && byId.length && !byId.includes(match))
  )
    throw new SourceError("issuer");
  return match.ticker_code;
}
async function readIssuer(db: Db, symbol: string) {
  return scan<Document>((i) =>
    db
      .from("edinet_documents")
      .select("meta,snapshot,state,ticker,attempts")
      .eq("ticker", symbol)
      .order("doc")
      .range(i, i + 499),
  );
}

export function historyDays() {
  const value = Number(process.env.EDINET_HISTORY_DAYS);
  return Number.isInteger(value) && value > 0 && value <= 3650 ? value : 245;
}

// Reconcile separately from EDINET. Retry a partially applied batch against the old cache.
export async function syncOffers(db: Db, token: string, prior: Offer[], deadline: number) {
  const signal = AbortSignal.timeout(4500);
  const rows = await scan<Disclosure>((i) =>
    db
      .from("tdnet_events")
      .select("ticker,company_name,disclosed_at,headline,source_title,pdf_url,source_url")
      .or("headline.like.*公開買付*,source_title.like.*公開買付*")
      .order("disclosed_at")
      .order("id")
      .range(i, i + 499)
      .abortSignal(signal),
  );
  if (!rows.length && prior.length) throw Error("TDnet is empty");
  const current = offersFrom(rows);
  const symbols = new Set([...prior, ...current].map((o) => o.ticker));
  const changed = new Map<string, Offer[]>();
  for (const ticker of symbols) {
    const group = current.filter((o) => o.ticker === ticker);
    if (
      JSON.stringify(group.map((o) => [o.url, o.state, o.at, o.buyer])) ===
      JSON.stringify(prior.filter((o) => o.ticker === ticker).map((o) => [o.url, o.state, o.at, o.buyer]))
    )
      continue;
    changed.set(ticker, group);
  }
  // One request per batch, even on the first tick when every offer is new.
  const tickers = [...changed.keys()];
  for (let offset = 0; offset < tickers.length; offset += 100) {
    const events = await scan<{ id: string; ticker: string; payload: Card }>((i) =>
      db
        .from("edinet_events")
        .select("id,ticker,payload")
        .in("ticker", tickers.slice(offset, offset + 100))
        .eq("visible", true)
        .order("id")
        .range(i, i + 499)
        .abortSignal(signal),
    );
    const changes = events
      .filter((e) => e.payload.kind !== "major")
      .map((e) => {
        const { tob, signals } = reviseTob(e.payload, changed.get(e.ticker)!, new Date().toISOString());
        return { id: e.id, tob, signals };
      });
    for (let i = 0; i < changes.length; i += 100) {
      if (Date.now() > deadline) throw Error("time");
      await db
        .rpc("edinet_reclassify", { token, changes: changes.slice(i, i + 100) })
        .abortSignal(signal)
        .throwOnError();
    }
  }
  return current;
}

async function processOne(
  db: Db,
  api: EdinetClient,
  token: string,
  revision: number,
  periods: Period[],
  companies: Company[],
  item: Document,
  offers: Offer[],
) {
  const { meta } = item;
  let symbol = item.ticker;
  let snapshot: Snapshot | null = null;
  let problem: string | null = null;
  let outcome = "done";
  if (meta.hidden) outcome = "hidden";
  else {
    if (["130", "170", "360"].includes(meta.type) && !meta.parent) throw new SourceError("parent");
    const table = await api.table(meta);
    let parent: Pick<Document, "ticker" | "state" | "snapshot" | "meta"> | null | undefined;
    if (meta.parent) {
      parent = (
        await db
          .from("edinet_documents")
          .select("ticker,state,snapshot,meta")
          .eq("doc", meta.parent)
          .maybeSingle()
          .throwOnError()
      ).data;
      if (!parent?.snapshot || parent.state === "hidden") throw new SourceError("parent");
    }
    symbol = resolveCompany(
      companies,
      meta,
      table.security || (!meta.security ? (parent?.ticker ?? undefined) : undefined),
    );
    if (parent && parent.ticker !== symbol) throw new SourceError("issuer");
    if (parent?.snapshot && parent.snapshot.class !== table.class) throw new SourceError("review");
    // Historical rows are comparison-only. A paused period cannot receive a new event.
    const selected = meta.historical ? periods.filter((p) => !p.until_at) : activeAt(periods, meta.submitted);
    try {
      snapshot = capture(table, selected);
    } catch {
      throw new SourceError("review");
    }
    if (Object.values(snapshot.matches).some((m) => m.pct === null)) {
      outcome = "review";
      problem = "ratio";
    }
  }
  const related = symbol ? await readIssuer(db, symbol) : [];
  const filings = related.filter((f) => f.meta.doc !== meta.doc && f.state !== "hidden");
  filings.push({ ...item, meta, snapshot });
  const cards = derive(
    filings,
    periods,
    offers.filter((o) => o.ticker === symbol),
    historyDays(),
  );
  if (process.env.EDINET_ADVANCED_ENABLED === "0") {
    for (const card of cards) {
      card.suspended = true;
      card.labels = [];
      card.signals = [];
      card.peers = [];
      card.tob = [];
    }
  }
  if (
    !problem &&
    cards.some((c) => c.doc === meta.doc && c.labels?.some((label) => label.endsWith("要確認")))
  ) {
    outcome = "review";
    problem = "purpose";
  }
  await db
    .rpc("edinet_finish", {
      token,
      rev: revision,
      target: meta.doc,
      symbol,
      data: snapshot,
      outcome,
      problem,
      cards,
    })
    .throwOnError();
}

// Signed, non-publishing readiness check against a real document and current subscriptions.
// No enqueue/finish calls. Never return identities, document text, user IDs or email addresses.
export async function checkDocument(day: string, doc: string) {
  const db = database();
  const api = new EdinetClient();
  const meta = (await api.list(day)).find((m) => m.doc === doc && !m.hidden);
  if (!meta) throw new SourceError("invalid");
  const table = await api.table(meta);
  const periods = await scan<Period>((i) =>
    db
      .from("edinet_periods")
      .select("id,since,until_at,identity_data")
      .is("until_at", null)
      .order("id")
      .range(i, i + 499),
  );
  const companies = await scan<Company>((i) =>
    db
      .from("companies")
      .select("ticker_code,edinet_code")
      .order("ticker_code")
      .range(i, i + 499),
  );
  const ticker = resolveCompany(companies, meta, table.security);
  const snapshot = capture(table, periods);
  const cards = derive(
    [{ meta, snapshot }],
    periods.map((p) => ({ ...p, since: meta.submitted })),
  );
  let admins = 0;
  for (const id of (process.env.EDINET_ADMIN_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const {
      data: { user },
    } = await db.auth.admin.getUserById(id);
    if (!user?.email) continue;
    const { data } = await db
      .from("allowed_users")
      .select("email")
      .eq("email", user.email)
      .maybeSingle()
      .throwOnError();
    const grant = permission(user, !!data);
    if (typeof grant !== "number" && grant.admin) admins++;
  }
  return {
    mode: "check",
    ticker,
    active: periods.length,
    admins,
    matches: cards.map(({ kind, pct, previous, rank, shares }) => ({ kind, pct, previous, rank, shares })),
  };
}

export async function runMonitor() {
  const db = database(),
    token = randomUUID();
  const deadline = Date.now() + 49500;
  const api = new EdinetClient(process.env.EDINET_API_KEY, undefined, 1100, deadline);
  const { data } = await db.rpc("edinet_claim", { token }).throwOnError();
  const run = data?.[0];
  if (!run) return { skipped: true };
  let processed = 0;
  const release: Record<string, unknown> = {
    lease: null,
    expires: null,
    failures: 0,
    issue: null,
    retry_at: null,
  };
  const today = dayJst(Date.now()),
    start = dayJst(Date.parse(run.started));
  const now = () => new Date().toISOString();
  const enqueue = async (items: Meta[]) => {
    for (let i = 0; i < items.length; i += 200)
      await db.rpc("edinet_enqueue", { token, items: items.slice(i, i + 200) }).throwOnError();
  };
  try {
    const days = nextDays(today, start, run.cursor_day);
    const recent = await db
      .from("edinet_days")
      .select("checked")
      .eq("day", shift(today, -1))
      .maybeSingle()
      .throwOnError();
    if (
      recent.data &&
      dayJst(Date.parse(recent.data.checked)) === today &&
      run.cursor_day === shift(today, -1)
    ) {
      days.splice(1, 1);
    }
    const old = (
      await db
        .from("edinet_days")
        .select("day")
        .lt("day", shift(today, -1))
        .lt("checked", new Date(Date.now() - DAY).toISOString())
        .order("checked")
        .limit(1)
        .throwOnError()
    ).data?.[0];
    if (old && !days.includes(old.day)) days.push(old.day);
    for (const day of days) {
      const docs = await api.list(day);
      // Do not queue all of installation day's earlier filings. Revisit existing
      // comparison documents only if there is an operation on them.
      const earlier = docs.filter((m) => Date.parse(m.submitted) < Date.parse(run.started));
      const fresh = docs.filter((m) => Date.parse(m.submitted) >= Date.parse(run.started));
      if (earlier.length) {
        const known = new Set<string>();
        for (let i = 0; i < earlier.length; i += 100) {
          const { data } = await db
            .from("edinet_documents")
            .select("doc")
            .in(
              "doc",
              earlier.slice(i, i + 100).map((m) => m.doc),
            )
            .throwOnError();
          for (const row of data ?? []) known.add(row.doc);
        }
        fresh.push(...earlier.filter((m) => known.has(m.doc)).map((m) => ({ ...m, historical: true })));
      }
      await enqueue(fresh);
      await db.from("edinet_days").upsert({ day, checked: now() }).throwOnError();
      if (day === today) release.last_list = now();
      if (day === (run.cursor_day ? shift(run.cursor_day, 1) : start) && day < today)
        release.cursor_day = day;
    }
    const queue = async (historical: boolean) =>
      (
        await db
          .from("edinet_documents")
          .select("meta,snapshot,ticker,state,attempts")
          .eq("historical", historical)
          .in("state", ["pending", "retry"])
          .lte("due", now())
          .order("submitted", { ascending: false })
          .order("doc")
          .limit(40)
          .throwOnError()
      ).data as Document[];
    let offers: Offer[] = run.offers ?? [];
    if (Date.now() + 18000 < deadline && process.env.EDINET_ADVANCED_ENABLED !== "0") {
      try {
        offers = await syncOffers(db, token, offers, deadline - 14000);
        Object.assign(release, { offers, tob_checked: now(), tob_issue: null });
      } catch {
        release.tob_issue = "tdnet";
      }
    }
    const live = await queue(false);
    const waiting = live.length >= 30 ? live : [...live, ...(await queue(true))];
    if (waiting.length) {
      const periods = await scan<Period>((i) =>
        db
          .from("edinet_periods")
          .select("id,since,until_at,identity_data")
          .order("id")
          .range(i, i + 499),
      );
      const companies = await scan<Company>((i) =>
        db
          .from("companies")
          .select("ticker_code,edinet_code")
          .order("ticker_code")
          .range(i, i + 499),
      );
      for (const item of waiting) {
        if (Date.now() + 14000 >= deadline) break;
        try {
          await processOne(db, api, token, run.revision, periods, companies, item, offers);
          processed++;
        } catch (e) {
          if (!(e instanceof SourceError) || e.kind === "auth" || e.kind === "rate") throw e;
          if (e.kind === "timeout") break;
          const attempts = item.attempts + 1;
          await db
            .from("edinet_documents")
            .update({
              attempts,
              issue: e.kind,
              state: attempts >= 5 ? "review" : "retry",
              due: new Date(Date.now() + 1000 * backoff(attempts)).toISOString(),
            })
            .eq("doc", item.meta.doc)
            .throwOnError();
        }
      }
    }
    // One low priority list per tick, narrowed to issuers still lacking comparison evidence.
    if (live.length < 5 && Date.now() + 15000 < deadline) {
      const oldest = run.history_day ?? shift(start, 1);
      const day = shift(oldest, -1);
      if (day >= shift(start, -historyDays())) {
        const missing = await db
          .from("edinet_events")
          .select("ticker,payload")
          .eq("visible", true)
          .or(
            "and(previous_pct.is.null,payload->>basis.is.null),and(payload->>kind.eq.change,payload->>entry.is.null)",
          )
          .limit(500)
          .throwOnError();
        const unresolved = await db
          .from("edinet_documents")
          .select("meta")
          .eq("issue", "parent")
          .limit(100)
          .throwOnError();
        if (missing.data?.length || unresolved.data?.length) {
          const symbols = new Set((missing.data ?? []).map((c) => c.ticker));
          const issuers = new Set<string>((unresolved.data ?? []).map((d) => d.meta.issuer).filter(Boolean));
          const parents = new Set((unresolved.data ?? []).map((d) => d.meta.parent).filter(Boolean));
          if (symbols.size) {
            const targets = await db
              .from("edinet_documents")
              .select("meta")
              .in("ticker", [...symbols])
              .limit(1000)
              .throwOnError();
            for (const d of targets.data ?? []) if (d.meta.issuer) issuers.add(d.meta.issuer);
          }
          const selected = (await api.list(day)).filter(
            (m) =>
              !m.hidden &&
              Date.parse(m.submitted) < Date.parse(run.started) &&
              (parents.has(m.doc) || (m.issuer && issuers.has(m.issuer))),
          );
          await enqueue(selected.map((m) => ({ ...m, historical: true })));
          release.history_day = day;
        }
      }
    }
    return { processed };
  } catch (e) {
    const kind = e instanceof SourceError ? e.kind : "database";
    release.issue = kind;
    release.failures = run.failures + 1;
    release.retry_at = new Date(
      Date.now() + 1000 * (kind === "auth" ? 21600 : backoff(run.failures + 1)),
    ).toISOString();
    return { processed, issue: kind };
  } finally {
    await db.from("edinet_monitor").update(release).eq("lease", token).throwOnError();
  }
}
