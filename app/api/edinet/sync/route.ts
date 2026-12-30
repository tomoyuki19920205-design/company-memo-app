import { createHmac, timingSafeEqual } from "node:crypto";
import { runMonitor, checkDocument } from "@/lib/edinet/monitor";
import { database } from "@/lib/edinet/server";
import { SourceError } from "@/lib/edinet/client";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const secret = process.env.EDINET_CRON_SECRET;
  const tick = req.headers.get("x-edinet-time") ?? "";
  const action = req.headers.get("x-edinet-action") ?? "sync";
  const proof = req.headers.get("x-edinet-signature") ?? "";
  if (!secret || secret.length < 32 || !/^\d{10}$/.test(tick) ||
      Math.abs(Date.now() / 1000 - Number(tick)) > 60 || !/^[a-f0-9]{64}$/.test(proof))
    return new Response(null, { status: 401 });
  const expected = createHmac("sha256", secret).update("edinet:v1:" + tick + ":" + action).digest();
  if (!timingSafeEqual(expected, Buffer.from(proof,"hex"))) return new Response(null,{status:401});
  const probe = /^check:(\d{4}-\d\d-\d\d):(S[A-Z0-9]{7})$/.exec(action);
  if (!probe && action !== "sync") return new Response(null,{status:400});
  if (process.env.EDINET_ENABLED !== "1" || (!probe && process.env.EDINET_MONITOR_ENABLED !== "1"))
    return new Response(null, { status: 204 });
  try {
    const {data} = await database().from("edinet_monitor").update({last_signed_tick:Number(tick)})
      .eq("singleton",true).lt("last_signed_tick",Number(tick)).select("singleton").throwOnError();
    if (data?.length !== 1) return new Response(null,{status:409});
    if (probe) return Response.json(await checkDocument(probe[1], probe[2]),{headers:{"Cache-Control":"no-store"}});
    const result = await runMonitor();
    return Response.json(result, { status: result.issue ? 503 : 200 });
  } catch (e) {
    return Response.json({ issue: e instanceof SourceError ? e.kind : "database" }, { status: 503 });
  }
}
