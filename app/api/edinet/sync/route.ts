import { timingSafeEqual } from "node:crypto";
import { runMonitor } from "@/lib/edinet/monitor";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(req: Request) {
  const secret = process.env.EDINET_CRON_SECRET;
  const expected = Buffer.from("Bearer " + secret);
  const token = Buffer.from(req.headers.get("authorization") ?? "");
  if (!secret || secret.length < 32 || expected.length !== token.length || !timingSafeEqual(expected, token))
    return new Response(null, { status: 401 });
  if (process.env.EDINET_MONITOR_ENABLED !== "1" || process.env.EDINET_ENABLED !== "1")
    return new Response(null, { status: 204 });
  try {
    const result = await runMonitor();
    return Response.json(result, { status: result.issue ? 503 : 200 });
  } catch {
    return Response.json({ issue: "database" }, { status: 503 });
  }
}
