import { createSupabaseBrowser } from "./supabase-browser";
import { createEmptyGrid, type GridData, type GridMemoRecord } from "./memo-api";
import type { MemoMapType } from "./viewer-memo-model";

export type Edit = { period: string; quarter: string; colIdx: number; value: string };
type Cell = { col: number; before: string; value: string };
export type Draft = {
    period: string; quarter: string; cells: Cell[];
    state: "未送信" | "結果不明" | "失敗" | "競合" | "再取得失敗";
};
export const rowKey = (row: Pick<Draft, "period" | "quarter">) => row.period + "|" + row.quarter;

// The displayed draft is separate from the last verified server snapshot.
export function previewEdits(map: MemoMapType, rows: Draft[]): MemoMapType {
    if (!rows.length) return map;
    const preview = { ...map };
    for (const row of rows) {
        const key = rowKey(row);
        const grid = [...(preview[key] ?? [])];
        grid[0] = [...(grid[0] ?? [])];
        for (const cell of row.cells) grid[0][cell.col] = cell.value;
        preview[key] = grid;
    }
    return preview;
}

export function groupEdits(edits: Edit[], map: MemoMapType, queued: Draft[] = []): Draft[] {
    // Preserve the first observed value even if a different cell refreshes the row.
    const rows = new Map(queued.map(row => [rowKey(row), row]));
    for (const { period, quarter, colIdx, value } of edits) {
        const key = rowKey({ period, quarter });
        const row: Draft = rows.get(key) ?? { period, quarter, cells: [], state: "未送信" };
        const existing = row.cells.find(c => c.col === colIdx);
        if (existing) existing.value = value;
        else row.cells.push({ col: colIdx, value, before: map[key]?.[0]?.[colIdx] ?? "" });
        rows.set(key, row);
    }
    return [...rows.values()].map(r => ({ ...r, cells: r.cells.filter(c => c.value !== c.before) }))
        .filter(r => r.cells.length);
}

type Result = { grid?: GridData; pending?: Draft; undo?: Draft };
const valueAt = (grid: GridData, cell: Cell) => String(grid[0]?.[cell.col] ?? "");

// Never interpret a failed read as an absent row. Only modify the requested cells.
export async function commitRow(ticker: string, draft: Draft, current: () => boolean): Promise<Result> {
    const { period, quarter, cells } = draft;
    const client = createSupabaseBrowser();
    const table = () => client.from("company_memo_grids");
    const read = async () => {
        const { data, error } = await table().select("id,ticker,period,quarter,grid_json,updated_at")
            .eq("ticker", ticker).eq("period", period).eq("quarter", quarter).maybeSingle();
        if (error || (data && (!Array.isArray(data.grid_json) || !data.id || !data.updated_at)))
            throw new Error("メモ再取得失敗");
        return data as GridMemoRecord | null;
    };
    const pending = (state: Draft["state"], grid?: GridData): Result => ({ pending: { ...draft, state }, grid });
    let original;
    try { original = await read(); } catch { return pending("再取得失敗"); }
    const base = original?.grid_json ?? createEmptyGrid();
    const changes = cells.filter(cell => valueAt(base, cell) !== cell.value);
    // Already applied (including a lost response). Do not write or claim another editor's change.
    if (!changes.length) return { grid: base };
    if (changes.some(cell => valueAt(base, cell) !== cell.before)) return pending("競合", base);
    if (!current()) return { pending: draft };
    const grid = base.map(row => [...row]);
    grid[0] ??= [];
    for (const cell of changes) grid[0][cell.col] = cell.value;
    let rejected = false;
    let acknowledged = false;
    try {
        // Conditional UPDATE protects all other cells. INSERT deliberately cannot replace a competing row.
        const query = original
            ? table().update({ grid_json: grid }).eq("ticker", ticker).eq("period", period)
                .eq("quarter", quarter).eq("id", original.id!).eq("updated_at", original.updated_at)
            : table().insert({ ticker, period, quarter, grid_json: grid });
        const { data, error } = await query.select("id,updated_at").maybeSingle();
        acknowledged = !!data && !error;
        rejected = !!error?.code || (!error && !data);
    } catch { /* Lost response. Read before considering any retry. */ }
    if (!current()) return pending("結果不明");
    let latest;
    try { latest = await read(); } catch { return pending("再取得失敗"); }
    const actual = latest?.grid_json ?? createEmptyGrid();
    if (latest && cells.every(cell => valueAt(actual, cell) === cell.value)) {
        const reverse = changes.map(c => ({ col: c.col, before: c.value, value: c.before }));
        return { grid: actual, undo: acknowledged ? { period, quarter, cells: reverse, state: "未送信" } : undefined };
    }
    if (cells.some(c => valueAt(actual, c) !== c.before && valueAt(actual, c) !== c.value))
        return pending("競合", actual);
    return pending(rejected ? "失敗" : "結果不明", actual);
}
