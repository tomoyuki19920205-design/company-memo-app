import { useCallback, useLayoutEffect, useMemo, useState, type MutableRefObject } from "react";
import { commitRow, groupEdits, rowKey, type Draft, type Edit } from "@/lib/pl-memo-write";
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
        pending: [] as Draft[], running: false, temporary: false,
    }), [userId, ticker, generation]);
    const [, render] = useState(0);
    const persist = useCallback(() => {
        try {
            if (scope.pending.length) sessionStorage.setItem(scope.key, JSON.stringify(scope.pending));
            else sessionStorage.removeItem(scope.key);
            fallback.delete(scope.key);
            scope.temporary = false;
        } catch {
            fallback.set(scope.key, [...scope.pending]);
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
    }, [scope, userId, ticker]);

    const submit = useCallback(async function save(rows: Draft[], record = true) {
        if (!current() || !rows.length || scope.running) return false;
        scope.running = true;
        for (const row of rows) if (!scope.pending.includes(row)) scope.pending.push(row);
        persist();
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
                if (result.grid) {
                    map.current = { ...map.current, [rowKey(row)]: result.grid };
                    show(map.current);
                }
                if (result.pending) scope.pending[index] = result.pending;
                else scope.pending.splice(index, 1);
                if (result.undo) confirmed.push(result.undo);
                persist();
            }
            if (record && confirmed.length && current())
                pushUndo("PLメモ", () => {
                    if (scope.running) return false;
                    void save(confirmed, false);
                });
        } finally {
            scope.running = false;
            if (current()) persist();
        }
        return true;
    }, [current, map, persist, pushUndo, scope, show, ticker]);

    const paste = useCallback((edits: Edit[]) => {
        if (!current()) return;
        const rows = groupEdits(edits, map.current);
        // Keep distinct edits made while another request is pending. Do not resubmit successful cells.
        if (scope.running) {
            for (const row of rows) {
                if (!scope.pending.some(r => rowKey(r) === rowKey(row) && JSON.stringify(r.cells) === JSON.stringify(row.cells)))
                    scope.pending.push(row);
            }
            persist();
            return;
        }
        void submit(rows);
    }, [current, map, persist, scope, submit]);
    const edit = useCallback((period: string, quarter: string, colIdx: number, value: string) =>
        paste([{ period, quarter, colIdx, value }]), [paste]);
    const retry = () => { void submit([...scope.pending]); };
    const discardConflict = (row: Draft) => {
        if (!current() || scope.running || row.state !== "競合") return;
        scope.pending = scope.pending.filter(r => r !== row);
        persist();
    };
    return { edit, paste, retry, discardConflict, pending: scope.pending, busy: scope.running, temporary: scope.temporary };
}
