import type { SupabaseClient } from "@supabase/supabase-js";

/** Per-user flags and shared comment counts for the already visible page. */
export async function loadEventRelations(
  supabase: SupabaseClient,
  eventIds: string[],
  opts: { userId: string; signal?: AbortSignal },
) {
  // UUID lists of 1,000 entries exceed the gateway URL limit. Keep each GET bounded.
  const relatedTables = ["tdnet_event_reads", "tdnet_event_stars", "tdnet_event_comments"];
  const relatedRows: { event_id: string }[][] = [[], [], []];
  const tasks = relatedTables.flatMap((table, index) => {
    const chunks: { table: string; index: number; ids: string[] }[] = [];
    for (let i = 0; i < eventIds.length; i += 100) chunks.push({ table, index, ids: eventIds.slice(i, i + 100) });
    return chunks;
  });
  let nextTask = 0;
  // Bound concurrency across all three tables, not six workers per table.
  await Promise.all(Array.from({ length: Math.min(6, tasks.length) }, async () => {
    while (nextTask < tasks.length) {
      const { table, index, ids } = tasks[nextTask++];
      for (let offset = 0; ; offset += 1000) {
        opts.signal?.throwIfAborted();
        let request = supabase.from(table).select("event_id").in("event_id", ids).order("id").range(offset, offset + 999);
        if (index < 2) request = request.eq("user_id", opts.userId);
        if (opts.signal) request = request.abortSignal(opts.signal);
        const { data, error } = await request;
        if (error) throw error;
        relatedRows[index].push(...(data || []));
        if (!data || data.length < 1000) break;
      }
    }
  }));
  const [reads, stars, commentCounts] = relatedRows;
  const readSet = new Set(reads.map(r => r.event_id));
  const starSet = new Set(stars.map(s => s.event_id));

  // コメント数を一括取得
  const commentCountMap = new Map<string, number>();
  (commentCounts || []).forEach((c: { event_id: string }) => {
    commentCountMap.set(c.event_id, (commentCountMap.get(c.event_id) || 0) + 1);
  });
  return { readSet, starSet, commentCountMap };
}
