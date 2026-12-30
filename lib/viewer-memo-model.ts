import type { GridData, GridMemoRecord, ManualTableType } from "./memo-api";

export type MemoMapType = { [key: string]: GridData };

/** 手入力メモ専用行 state 型 */
export type ManualTableMemos = {
    pl_cum: string[][];
    pl_q: string[][];
    segment_cum: string[][];
    segment_q: string[][];
    segment_manual: string[][];
};

/** 手入力メモ初期値 */
const MANUAL_ROW_COUNT = 4;

export const EMPTY_MANUAL_MEMOS: ManualTableMemos = {
    pl_cum:         Array.from({ length: MANUAL_ROW_COUNT }, () => []),
    pl_q:           Array.from({ length: MANUAL_ROW_COUNT }, () => []),
    segment_cum:    Array.from({ length: MANUAL_ROW_COUNT }, () => []),
    segment_q:      Array.from({ length: MANUAL_ROW_COUNT }, () => []),
    segment_manual: [],  // 行数は cumRows.length に連動
};

export function buildMemoMap(memos: Map<string, GridMemoRecord>): MemoMapType {
    const map: MemoMapType = {};
    memos.forEach((record, key) => {
        map[key] = record.grid_json;
    });
    return map;
}

/** loadManualTableMemos の結果を ManualTableMemos 型に変換 */
export function buildManualTableMemos(
    raw: Record<ManualTableType, string[][] | null>
): ManualTableMemos {
    const pad = (grid: string[][] | null, rows: number): string[][] => {
        const base = (grid ?? []).map((r) => [...r]);
        while (base.length < rows) base.push([]);
        return base;
    };
    return {
        pl_cum:         pad(raw.pl_cum,         MANUAL_ROW_COUNT),
        pl_q:           pad(raw.pl_q,           MANUAL_ROW_COUNT),
        segment_cum:    pad(raw.segment_cum,    MANUAL_ROW_COUNT),
        segment_q:      pad(raw.segment_q,      MANUAL_ROW_COUNT),
        segment_manual: (raw.segment_manual ?? []).map((r) => [...r]),
    };
}
