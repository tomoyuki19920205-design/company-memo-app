import React from "react";
import type { ColumnDef } from "./ResizableTable";
import type { KpiDefMap } from "@/lib/kpi-api";

// ============================================================
// PLテーブルヘッダー
// ============================================================
export function PLTableHeader({
    columns,
    widths,
    onResizeStart,
    segHeaders,
    segWidths,
    onSegResizeStart,
    kpiSlots,
    kpiDefs,
    kpiWidths,
    onKpiResizeStart,
    editingKpiHeader,
    editingKpiHeaderValue,
    kpiHeaderInputRef,
    onStartKpiHeaderEdit,
    onEditingKpiHeaderValueChange,
    onCommitKpiHeaderEdit,
    onCancelKpiHeaderEdit,
}: {
    columns: ColumnDef[];
    widths: number[];
    onResizeStart: (colIndex: number, e: React.MouseEvent) => void;
    segHeaders?: { label: string; fullName?: string; className?: string }[];
    segWidths?: number[];
    onSegResizeStart?: (colIndex: number, e: React.MouseEvent) => void;
    kpiSlots?: readonly number[];
    kpiDefs?: KpiDefMap;
    kpiWidths?: number[];
    onKpiResizeStart?: (colIndex: number, e: React.MouseEvent) => void;
    editingKpiHeader?: number | null;
    editingKpiHeaderValue?: string;
    kpiHeaderInputRef?: React.RefObject<HTMLInputElement | null>;
    onStartKpiHeaderEdit?: (slot: number) => void;
    onEditingKpiHeaderValueChange?: (v: string) => void;
    onCommitKpiHeaderEdit?: () => void;
    onCancelKpiHeaderEdit?: () => void;
}) {
    return (
        <thead>
            <tr>
                {columns.map((col, idx) => (
                    <th
                        key={col.key}
                        className={col.className || ""}
                        style={{ width: widths[idx], minWidth: widths[idx] }}
                    >
                        <div className="th-content">
                            <span>{col.label}</span>
                            <div
                                className="resize-handle"
                                onMouseDown={(e) => onResizeStart(idx, e)}
                            />
                        </div>
                    </th>
                ))}
                {segHeaders?.map((eh, idx) => {
                    const w = segWidths?.[idx] ?? 90;
                    return (
                        <th
                            key={`seg-${idx}`}
                            className={`seg-header-cell ${eh.className || "num-col"}`}
                            style={{ width: w, minWidth: 24 }}
                            title={eh.fullName ?? eh.label}
                            data-fullname={eh.fullName ?? eh.label}
                        >
                            <div className="th-content">
                                <span className="seg-header-label">{eh.label}</span>
                                {onSegResizeStart && (
                                    <div
                                        className="resize-handle"
                                        onMouseDown={(e) => onSegResizeStart(idx, e)}
                                    />
                                )}
                            </div>
                        </th>
                    );
                })}
                {kpiSlots?.map((slot, idx) => {
                    const w = kpiWidths?.[idx] ?? 90;
                    const isEditing = editingKpiHeader === slot;
                    return (
                        <th
                            key={`kpi-${slot}`}
                            className="kpi-header-cell"
                            style={{ width: w, minWidth: 24 }}
                            onDoubleClick={() => onStartKpiHeaderEdit?.(slot)}
                        >
                            <div className="th-content">
                                {isEditing ? (
                                    <input
                                        ref={kpiHeaderInputRef as React.RefObject<HTMLInputElement>}
                                        className="kpi-header-input"
                                        value={editingKpiHeaderValue ?? ""}
                                        onChange={(e) => onEditingKpiHeaderValueChange?.(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") { e.preventDefault(); onCommitKpiHeaderEdit?.(); }
                                            if (e.key === "Escape") { e.preventDefault(); onCancelKpiHeaderEdit?.(); }
                                        }}
                                        onBlur={() => onCommitKpiHeaderEdit?.()}
                                    />
                                ) : (
                                    <span className="kpi-header-label" title="ダブルクリックで編集">{kpiDefs?.[slot] ?? `KPI ${slot}`}</span>
                                )}
                                {onKpiResizeStart && (
                                    <div
                                        className="resize-handle"
                                        onMouseDown={(e) => onKpiResizeStart(idx, e)}
                                    />
                                )}
                            </div>
                        </th>
                    );
                })}
            </tr>
        </thead>
    );
}
