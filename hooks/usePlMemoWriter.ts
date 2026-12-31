import { useCallback, useLayoutEffect, useMemo, useState, type MutableRefObject } from "react";
import { commitRow, groupEdits, previewEdits, rowKey, type Draft, type Edit } from "@/lib/pl-memo-write";
import type { MemoMapType } from "@/lib/viewer-memo-model";

type Options = {
    userId?: string; ticker: string; generation: number; map: MutableRefObject<MemoMapType>;
    show: (map: MemoMapType) => void; current: () => boolean;
    pushUndo: (label: string, action: () => void) => void;
};

// Tab-local drafts survive a reload, never substitute for the confirmed grid.
const fallback = new Map<string, Draft[]>();
function validDraft(d: Draft) {
    return typeof d?.period === "string" && typeof d.quarter === "string" &&
        !d.period.startsWith("__") && Array.isArray(d.cells) && d.cells.length > 0 &&
        d.cells.every(c => [0, 1].includes(c.col) && typeof c.before === "string" && typeof c.value === "string");
}

export function usePlMemoWriter({ userId, ticker, generation, map, show, current, pushUndo }: Options) {
    const scope = useMemo(() => ({
        key: "cv:unsaved:v1:" + JSON.stringify([userId, ticker]), generation,
        pending: [] as Draft[], active: [] as Draft[], queued: [] as Draft[],
        running: false, temporary: false, composing: false,
        timer: undefined as ReturnType<typeof setTimeout> | undefined,
    }), [userId, ticker, generation]);
    const [, render] = useState(0);
    const persist = useCallback(() => {
        const drafts = [...scope.pending, ...scope.queued];
        try {
            if (drafts.length) sessionStorage.setItem(scope.key, JSON.stringify(drafts));
            else sessionStorage.removeItem(scope.key);
            fallback.delete(scope.key);
            scope.temporary = false;
        } catch {
            fallback.set(scope.key, drafts);
            scope.temporary = true;
        }
        render(n => n + 1);
    }, [scope]);
    useLayoutEffect(() => {
        if (!userId || !ticker) return;
        try {
            const saved = fallback.get(scope.key) ?? JSON.parse(sessionStorage.getItem(scope.key) ?? "[]");
            if (Array.isArray(saved)) scope.pending = saved.filter(validDraft);
        } catch { scope.pending = fallback.get(scope.key) ?? []; scope.temporary = true; }
        render(n => n + 1);
        return () => clearTimeout(scope.timer);
    }, [scope, userId, ticker]);

    const submit = useCallback(async function save(rows: Draft[], record = true) {
        if (!current() || !rows.length || scope.running) return false;
        scope.running = true;
        // Recovered drafts can be stale. Only preview fresh local edits.
        scope.active = rows.filter(row => !scope.pending.includes(row));
        for (const row of rows) if (!scope.pending.includes(row)) scope.pending.push(row);
        const confirmed: Draft[] = [];
        try {
            for (const row of rows) {
                if (!current()) break;
                const index = scope.pending.indexOf(row);
                if (index === -1) continue;
                scope.pending[index] = { ...row, state: "結果不明" };
                persist();
                const result = await commitRow(ticker, row, current).catch(() => ({
                    pending: { ...row, state: "再取得失敗" as const }, grid: undefined, undo: undefined,
                }));
                if (!current()) break;
                scope.active.shift();
                if (result.grid) {
                    map.current = { ...map.current, [rowKey(row)]: result.grid };
                    show(map.current);
                }
                // A following edit expects our own write, never an intervening
                // editor's value. If that write failed, retain the original guard.
                if (result.pending) {
                    const next = scope.queued.find(r => rowKey(r) === rowKey(row));
                    const remaining = row.cells.filter(cell => {
                        const newer = next?.cells.find(c => c.col === cell.col);
                        if (!newer) return true;
                        newer.before = cell.before;
                        return false;
                    });
                    if (remaining.length) scope.pending[index] = { ...result.pending, cells: remaining };
                    else scope.pending.splice(index, 1);
                } else scope.pending.splice(index, 1);
                if (result.undo) confirmed.push(result.undo);
                persist();
            }
            if (record && confirmed.length && current())
                pushUndo("PLメモ", () => {
                    if (scope.running || scope.queued.length) return false;
                    void save(confirmed, false);
                });
        } finally {
            scope.running = false;
            if (current()) {
                if (scope.queued.length && !scope.timer && !scope.composing) void save(scope.queued.splice(0));
                else persist();
            }
        }
        return true;
    }, [current, map, persist, pushUndo, scope, show, ticker]);

    const flush = useCallback(() => {
        if (!current()) return;
        clearTimeout(scope.timer);
        scope.timer = undefined;
        scope.composing = false;
        if (!scope.running && scope.queued.length) void submit(scope.queued.splice(0));
    }, [current, scope, submit]);
    const paste = useCallback((edits: Edit[], mode?: "typing" | "composing") => {
        if (!current()) return;
        const base = previewEdits(map.current, scope.active);
        scope.queued = groupEdits(edits, base, scope.queued);
        clearTimeout(scope.timer);
        scope.composing = mode === "composing";
        scope.timer = mode === "typing" && scope.queued.length ? setTimeout(flush, 450) : undefined;
        if (scope.running || scope.composing || scope.timer || !scope.queued.length) persist();
        else flush();
    }, [current, map, persist, scope, flush]);
    const edit = useCallback((period: string, quarter: string, colIdx: number, value: string, mode?: "typing" | "composing") =>
        paste([{ period, quarter, colIdx, value }], mode), [paste]);
    const retry = () => { void submit([...scope.pending]); };
    const discardConflict = (row: Draft) => {
        if (!current() || scope.running || row.state !== "競合") return;
        scope.pending = scope.pending.filter(r => r !== row);
        persist();
    };
    const preview = (snapshot: MemoMapType) => previewEdits(snapshot, [...scope.active, ...scope.queued]);
    return { edit, paste, flush, preview, retry, discardConflict, pending: scope.pending,
        busy: scope.running || scope.queued.length > 0, temporary: scope.temporary };
}
