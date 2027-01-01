import { database } from "@/lib/edinet/server";
import { timingSafeEqual } from "node:crypto";
import { collect, hash, type Work } from "@/lib/discovery/reader";
export const maxDuration = 60;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const auth = req.headers.get("authorization") ?? "";
  if (
    !secret ||
    secret.length < 32 ||
    !timingSafeEqual(Buffer.from(hash(auth)), Buffer.from(hash("Bearer " + secret)))
  )
    return new Response(null, { status: 401 });
  if (process.env.DISCOVERY_DISABLED === "1") return new Response(null, { status: 503 });
  try {
    const db = database(),
      started = new Date().toISOString();
    const { data } = await db
      .from("discovery_tickets")
      .update({ started })
      .is("collected", null)
      .is("started", null)
      .gt("expires", started)
      .select("id,work")
      .maybeSingle()
      .throwOnError();
    if (!data) return new Response(null, { status: 204 });
    const result = await collect(data.work as Work);
    const finished = new Date().toISOString();
    await db
      .from("discovery_tickets")
      .update({ finished, result })
      .eq("id", data.id)
      .eq("started", started)
      .is("finished", null)
      .gt("expires", finished)
      .select("id")
      .single()
      .throwOnError();
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
