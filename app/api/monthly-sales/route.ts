import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { unstable_cache } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { completeHistory, readMonthly, type MonthlySource } from "@/lib/tdnet-alerts/monthly-source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const read = unstable_cache(readMonthly, ["monthly-all-stores-v1"], {revalidate: 86400});
const fields = "ticker,headline,disclosed_at,pdf_url,source_url";
const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: {"Cache-Control":"private, no-store", Vary:"Cookie"},
});

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return reply({},400);
  const jar = await cookies();
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    cookies:{ getAll:()=>jar.getAll(),setAll:()=>undefined },
  });
  const {data:{user},error} = await client.auth.getUser();
  if (error || !user) return reply({},401);
  // Resolve IDs under the same user session and RLS as the notification list.
  const query = () => client.from("tdnet_events").select(fields).eq("event_type","monthly_update").eq("status","active");
  const {data, error: lookupError} = await query().eq("id",id).maybeSingle();
  if (lookupError) return reply({},503);
  if (!data?.disclosed_at) return reply({},404);
  const current = data as MonthlySource;
  try {
    const points = await read(current);
    if (!points.some(p=>p.ratio === null)) return reply({points});
    const {data: older} = await query().eq("ticker",current.ticker)
      .lt("disclosed_at",current.disclosed_at)
      .gte("disclosed_at",new Date(Date.parse(current.disclosed_at)-135*86400000).toISOString())
      .order("disclosed_at",{ascending:false}).limit(6);
    return reply({points: await completeHistory(current,points,older ?? [],read)});
  } catch {
    console.warn("monthly PDF unavailable",id);
    return reply({},502);
  }
}
