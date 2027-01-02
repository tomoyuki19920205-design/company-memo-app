import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { collectAllPages } from "@/lib/screener-options";
import {loadFinancialProvenance} from "@/lib/financial-loader";
import {financialGrid} from "@/lib/discovery/quarter-check";
import focusSeed from "@/lib/discovery/priority-seed.json";
import { transitions,reversePlan,type Stamp } from "@/lib/discovery/focus";
import { bridge } from "@/lib/discovery/bridge";
import { historyCases, type Profile, latestSeries, type Series } from "@/lib/discovery/profile";
import type { Input } from "@/lib/discovery/research";
import type { Event,RecordBody } from "@/lib/discovery/parallel";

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
  if(params.has("focus")){
    if(process.env.DISCOVERY_FOCUS_DISABLED==="1")return reply({},503);
    const cut=new Date().toISOString();
    const stamps=await collectAllPages<Stamp>(async(from,to)=>{
      const {data}=await db.from("discovery_versions").select("id,ticker,frozen,stage")
        .lte("frozen",cut).order("frozen").order("id").range(from,to).throwOnError();
      return (data??[]) as Stamp[];
    });
    const {events,cursor,unique}=transitions(focusSeed,stamps);
    const tracked=[...new Set(events.map(e=>e.ticker))];
    const history=[];
    for(let i=0;i<tracked.length;i+=200){
      const block=await collectAllPages(async(from,to)=>{
      const {data}=await db.from("discovery_parallel").select("id,ticker,at_time,lane,basis,body")
        .eq("kind","result").in("lane",["deep","review"]).in("ticker",tracked.slice(i,i+200)).lte("at_time",cut)
        .order("at_time",{ascending:false}).order("id").range(from,to).throwOnError();
      return (data??[]).map(({body,...v})=>({...body,...v}));
      });
      history.push(...block);
    }
    const verified=focusSeed.filter(s=>stamps.some(v=>s.id===v.id&&s.ticker===v.ticker&&v.stage==="優先調査")).length;
    return reply({events,cursor,unique,verified,history,cut});
  }
  if (params.has("parallel")) {
    // Read through the same user's RLS session, independently of the main feed.
    if (ticker !== null) {
      if (!/^[A-Z0-9]{4}$/.test(ticker)) return reply({}, 400);
      const { data } = await db.from("discovery_parallel").select("id,ticker,at_time,lane,basis,body")
        .eq("kind","result").eq("ticker",ticker).order("at_time",{ascending:false}).limit(100).throwOnError();
      // Use only event metadata already visible to the caller. Never forward raw payloads or redirect URLs.
      const [events,snapshot]=await Promise.all([
        db.from("viewer_tdnet_events").select("headline,disclosed_at,detected_at,pdf_url")
          .eq("ticker",ticker).eq("status","active").lte("disclosed_at",new Date().toISOString())
          .order("disclosed_at",{ascending:false}).limit(300),
        db.from("discovery_parallel").select("body->cut,card:body->cards->"+ticker)
          .eq("kind","snapshot").eq("lane","summary").order("at_time",{ascending:false}).limit(1),
      ]);
      const summary=snapshot.data?.[0] as unknown as {cut:string;card:unknown[]}|undefined;
      const files=events.data?.map(d=>({headline:d.headline,disclosed_at:d.disclosed_at,detected_at:d.detected_at,
        pdf_url:d.pdf_url?.match(/\d{18}\.pdf$/)?.[0]}));
      let financial:ReturnType<typeof financialGrid>=[];
      if(process.env.DISCOVERY_IR_DISABLED!=="1")try{
        const cut=new Date(Date.now()+32400000).toISOString().slice(0,7);
        const from=String(Number(cut.slice(0,4))-4)+"-01-01";
        const [{data:actual},meta]=await Promise.all([
          db.from("api_latest_financials_canonical").select("period,quarter,sales,operating_profit,source").eq("ticker",ticker).gte("period",from).order("period",{ascending:false}).limit(28).throwOnError(),
          loadFinancialProvenance(db,[ticker],from)
        ]);
        financial=financialGrid(actual??[],meta,cut);
      }catch{ /* The legacy comparison remains available independently. */ }
      return reply({history:data,files,cut:summary?.cut,card:summary?.card,financial});
    }
    const [base,summary,history] = await Promise.all([
      db.from("discovery_parallel").select("body").eq("kind","snapshot").eq("lane","baseline").single().throwOnError(),
      db.from("discovery_parallel").select("at_time,body").eq("kind","snapshot").eq("lane","summary")
        .order("at_time",{ascending:false}).limit(1).single().throwOnError(),
      collectAllPages(async (from,to) => {
        const {data} = await db.from("discovery_parallel")
          .select("id,ticker,at_time,lane,basis,body->status,body->decision,body->due,body->previousKey,body->model,body->price,body->priceDay,body->docs,body->evidence")
          .eq("kind","result").order("at_time",{ascending:false}).order("id").range(from,to).throwOnError();
        return ((data??[]) as unknown as (Event&RecordBody)[]).map(({evidence,...brief})=>({
          ...brief, comparedMonths:evidence?.filter(e=>e.family==="earnings"&&e.complete===true&&e.fiscal)
            .map(e=>e.fiscal!.slice(0,7))??[],
        }));
      }),
    ]);
    return reply({initial:base.data?.body.initial, ...summary.data?.body, captured:summary.data?.at_time,history});
  }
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
      stage?: string;
      reverse?:ReturnType<typeof reversePlan>;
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
          if(test&&(row.stage==="優先調査"||focusSeed.some(s=>s.ticker===row.ticker)))
             row.reverse=reversePlan(row,record.inputs,p?.perShare);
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
