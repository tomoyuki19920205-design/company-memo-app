import { authorize, change, scan, type Access } from "@/lib/edinet/server";
import type { FeedItem, Investor } from "@/lib/edinet/model";

export const dynamic = "force-dynamic";
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
const disabled = () => process.env.EDINET_ENABLED !== "1";
async function management({ db, admin }: Access) {
  const [people, monitor, pending, review, issue, conflicts] = await Promise.all([
    scan<Investor>((i) =>
      db
        .from("edinet_investors")
        .select("id,name,aliases,code,status,category,priority,is_group,group_id")
        .neq("status", "deleted")
        .order("id")
        .range(i, i + 499),
    ),
    db
      .from("edinet_monitor")
      .select("last_list,last_processed,tob_checked,tob_issue,issue,retry_at,cursor_day")
      .single()
      .throwOnError(),
    db
      .from("edinet_documents")
      .select("submitted", { count: "exact" })
      .in("state", ["pending", "retry"])
      .order("submitted")
      .limit(1)
      .throwOnError(),
    db
      .from("edinet_documents")
      .select("doc", { count: "exact", head: true })
      .eq("state", "review")
      .throwOnError(),
    db
      .from("edinet_documents")
      .select("issue")
      .in("state", ["retry", "review"])
      .order("submitted", { ascending: false })
      .limit(1)
      .throwOnError(),
    db.from("edinet_seed_log").select("original_name").eq("disposition", "review").throwOnError(),
  ]);
  return reply({
    people: people.filter((p) => !p.group_id || people.some((g) => g.id === p.group_id && g.is_group)),
    admin,
    health: {
      ...monitor.data,
      pending: pending.count,
      review: (review.count ?? 0) + (conflicts.data?.length ?? 0),
      conflicts: conflicts.data?.map((row) => row.original_name),
      oldest: pending.data?.[0]?.submitted,
      problem: issue.data?.[0]?.issue,
      running: process.env.EDINET_MONITOR_ENABLED === "1",
    },
  });
}
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  if (disabled()) return reply({ disabled: true, items: [] });
  try {
    const access = await authorize();
    if (typeof access === "number") return reply({}, access);
    if (params.has("manage")) return await management(access);
    const { db, id } = access;
    const since = params.get("since"),
      until = params.get("until");
    if ([since, until].some((v) => v && !Number.isFinite(Date.parse(v)))) return reply({}, 400);
    const rows = await scan<FeedItem & { edinet_flags: Pick<FeedItem, "is_read" | "is_starred">[] }>((i) => {
      let q = db
        .from("edinet_events")
        .select("id,ticker,submitted,detected,payload,edinet_flags(is_read,is_starred)")
        .eq("visible", true)
        .eq("edinet_flags.user_id", id);
      if (since) q = q.gte("submitted", since);
      if (until) q = q.lt("submitted", until);
      return q
        .order("submitted", { ascending: false })
        .order("id")
        .range(i, i + 499);
    });
    const symbols = [...new Set(rows.map((r) => r.ticker))];
    const names = new Map<string, string>();
    for (let i = 0; i < symbols.length; i += 100) {
      const { data } = await db
        .from("companies")
        .select("ticker_code,name_ja")
        .in("ticker_code", symbols.slice(i, i + 100))
        .throwOnError();
      for (const c of data ?? []) names.set(c.ticker_code, c.name_ja);
    }
    return reply({
      items: rows.map(({ edinet_flags, ...r }) => ({
        ...r,
        id: "edinet:" + r.id,
        company: names.get(r.ticker) ?? "",
        is_read: edinet_flags[0]?.is_read ?? false,
        is_starred: edinet_flags[0]?.is_starred ?? false,
      })),
    });
  } catch {
    return reply({}, 503);
  }
}
export async function POST(req: Request) {
  if (disabled()) return reply({}, 404);
  if (
    req.headers.get("origin") !== new URL(req.url).origin ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return reply({}, 403);
  try {
    const user = await authorize();
    if (typeof user === "number") return reply({}, user);
    const op = change(await req.json(), user);
    if (typeof op === "number") return reply({}, op);
    if (op.flag) {
      await user.db.from("edinet_flags").upsert(op.flag, { onConflict: "user_id,event_id" }).throwOnError();
    } else {
      const { error } = await user.db.rpc("p_category" in op.args ? "edinet_save" : "edinet_manage", op.args);
      if (error) return reply({}, error.code === "23505" || error.message === "duplicate" ? 409 : 400);
    }
    return reply({ ok: true });
  } catch {
    return reply({}, 503);
  }
}
