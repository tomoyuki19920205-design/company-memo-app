import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { collectAllPages } from "@/lib/screener-options";
import { bridge } from "@/lib/discovery/bridge";
import { historyCases, type Profile, latestSeries, type Series } from "@/lib/discovery/profile";
import type { Input } from "@/lib/discovery/research";

export const dynamic = "force-dynamic";
function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}
async function route(req: Request) {
  if (process.env.DISCOVERY_DISABLED === "1") return reply({}, 503);
  const jar = await cookies();
  const db = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: { getAll: () => jar.getAll(), setAll: () => undefined },
    },
  );
  const {
    data: { user },
    error,
  } = await db.auth.getUser();
  if (error || !user?.email || user.is_anonymous) return reply({}, 401);
  const { data: runs } = await db
    .from("discovery_runs")
    .select("*")
    .order("started", { ascending: false })
    .limit(6)
    .throwOnError();
  if (!runs?.length) return reply({}, 403);
  if (req.method === "POST") {
    if (
      req.headers.get("origin") !== new URL(req.url).origin ||
      req.headers.get("content-type") !== "application/json"
    )
      return reply({}, 403);
    const { id } = await req.json();
    if (!Number.isSafeInteger(id) || id <= 0) return reply({}, 400);
    const { error } = await db.from("discovery_reads").insert({ note_id: id });
    return error && error.code !== "23505" ? reply({}, 403) : reply({ ok: true });
  }
  const params = new URL(req.url).searchParams,
    ticker = params.get("ticker");
  if (ticker !== null) {
    if (!/^[A-Z0-9]{4}$/.test(ticker)) return reply({}, 400);
    const { data: versions } = await db
      .from("discovery_versions")
      .select("*")
      .eq("ticker", ticker)
      .order("id", { ascending: false })
      .limit(20)
      .throwOnError();
    const current = versions?.[0];
    if (!current) return reply({ versions: [], peers: [] });
    const { data: basis } = await db
      .from("discovery_basis")
      .select("inputs,observed")
      .eq("version_id", current.id)
      .maybeSingle()
      .throwOnError();
    if (basis) current.body.basis = basis.inputs;
    const { data: peers } = await db
      .from("discovery_feed")
      .select("ticker,body->per")
      .eq("body->>sector", current.body.sector ?? "")
      .eq("body->>price_as_of", current.body.price_as_of ?? "")
      .eq("body->>universe_date", current.body.universe_date)
      .neq("ticker", ticker)
      .limit(1000)
      .throwOnError();
    const { data: research } = await db
      .from("discovery_research")
      .select("*")
      .eq("ticker", ticker)
      .maybeSingle()
      .throwOnError();
    return reply({ versions, peers, research });
  }
  if (params.has("results")) {
    const { data: results } = await db
      .from("discovery_results")
      .select("*,discovery_versions(ticker,stage,tags)")
      .order("end_day", { ascending: false })
      .limit(1000)
      .throwOnError();
    const { data: nav } = await db
      .from("discovery_nav")
      .select("*")
      .order("day", { ascending: false })
      .limit(250)
      .throwOnError();
    return reply({ results, nav });
  }
  const rows = await collectAllPages<
    Input & {
      ticker: string;
      id: number;
      review_on?: string;
      down?: number;
      required?: number;
      proxy?: number;
      scanned?: number;
      segments?: string[];
      supported?: boolean;
    }
  >(async (from, to) => {
    const { data } = await db
      .from("discovery_feed")
      .select(
        "ticker,id,tags,stage,review_on,first_seen,frozen,body->name,body->sector,body->cap,body->turnover,body->op,body->sales,body->per,body->yield,body->growth,body->r20,body->raw20,body->facts,body->plans,body->price,body->price_as_of",
      )
      .order("ticker")
      .range(from, to)
      .throwOnError();
    return (data ?? []) as unknown as (Input & { ticker: string; id: number })[];
  });
  // Keep full revision records server-side until a user opens the evidence.
  const map = new Map(rows.map((row) => [row.id, row]));
  const profiles = await collectAllPages<Profile & { ticker: string; parsed?: number }>(async (from, to) => {
    const { data } = await db
      .from("discovery_research")
      .select("ticker,profile->history,profile->perShare,profile->segments,coverage->parsed")
      .order("ticker")
      .range(from, to)
      .throwOnError();
    return (data ?? []) as unknown as (Profile & { ticker: string; parsed?: number })[];
  });
  const byTicker = new Map(profiles.map((p) => [p.ticker, p]));
  const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const batches = Array.from({ length: Math.ceil(rows.length / 300) }, (_, i) =>
    rows.slice(i * 300, (i + 1) * 300).map((r) => r.id),
  );
  for (let start = 0; start < batches.length; start += 4) {
    await Promise.all(
      batches.slice(start, start + 4).map(async (ids) => {
        const { data } = await db
          .from("discovery_basis")
          .select("version_id,inputs")
          .in("version_id", ids)
          .throwOnError();
        for (const record of data ?? []) {
          const row = map.get(record.version_id);
          if (!row) continue;
          const p = byTicker.get(row.ticker);
          row.segments = p?.segments?.filter((s) => s.seq === 1).map((s) => s.name);
          row.scanned = p?.parsed;
          if (row.review_on && row.review_on < day) continue;
          const cases = historyCases(row, record.inputs, p);
          row.proxy = cases?.[1].peg?.peg;
          row.supported = !!cases;
          const test = bridge(row, record.inputs);
          row.down = test?.cases[0]?.price?.pricePct;
          row.required = test?.required?.[0]?.growth;
        }
      }),
    );
  }
  const { data: notes } = await db
    .from("discovery_notes")
    .select("*,discovery_reads(seen)")
    .order("id", { ascending: false })
    .limit(20)
    .throwOnError();
  const { data: latest } = await db
    .from("discovery_runs")
    .select("id")
    .order("started", { ascending: false })
    .limit(1)
    .throwOnError();
  if (latest?.[0]?.id !== runs[0].id) return reply({}, 409);
  const { data: runtime } = await db.from("discovery_runtime").select("*").single().throwOnError();
  const { data: points } = await db
    .from("discovery_series")
    .select("*")
    .order("day", { ascending: false })
    .limit(120)
    .throwOnError();
  const series = ["DEXJPUS", "WPU102502"]
    .map((s) => latestSeries((points as Series[]).filter((x) => x.symbol === s)))
    .filter(Boolean);
  return reply({ runs, rows, notes, runtime, series });
}
async function handle(req: Request) {
  try {
    return await route(req);
  } catch {
    return reply({}, 503);
  }
}
export { handle as GET, handle as POST };
