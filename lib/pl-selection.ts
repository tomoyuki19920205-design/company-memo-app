/** 範囲選択 */
export interface SelectionRange {
    tableId: "cum" | "q" | "memo_kpi" | "pl_cum_manual" | "pl_q_manual";
    startRow: number;
    startColIdx: number;  // 絶対列インデックス (0-based)
    endRow: number;
    endColIdx: number;
}

// TSVクォーティング (改行/タブを含むセルをダブルクォートで囲む)
export const quoteTsvCell = (val: string): string => {
    if (val.includes("\t") || val.includes("\n") || val.includes("\r") || val.includes('"')) {
        return '"' + val.replace(/"/g, '""') + '"';
    }
    return val;
};

export function rangeAsTsv(
    selectionRange: SelectionRange | null,
    getCellDisplayValue: (table: SelectionRange["tableId"], row: number, column: number) => string,
): string {
    if (!selectionRange) return "";
    const minRow = Math.min(selectionRange.startRow, selectionRange.endRow);
    const maxRow = Math.max(selectionRange.startRow, selectionRange.endRow);
    const minCol = Math.min(selectionRange.startColIdx, selectionRange.endColIdx);
    const maxCol = Math.max(selectionRange.startColIdx, selectionRange.endColIdx);
    const lines: string[] = [];
    for (let r = minRow; r <= maxRow; r++) {
        const cells: string[] = [];
        for (let c = minCol; c <= maxCol; c++) {
            cells.push(quoteTsvCell(getCellDisplayValue(selectionRange.tableId, r, c)));
        }
        lines.push(cells.join("\t"));
    }
    return lines.join("\n");
}
