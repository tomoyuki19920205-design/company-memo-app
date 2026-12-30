import { useCallback, useEffect, useRef, useState } from "react";

export function usePlColumnWidths(segColCount: number) {
    // セグメント列幅管理 (動的列数に対応)
    const [segWidths, setSegWidths] = useState<number[]>(() => {
        if (typeof window !== "undefined" && segColCount > 0) {
            try {
                const saved = localStorage.getItem("seg-col-widths");
                if (saved) {
                    const parsed = JSON.parse(saved) as number[];
                    if (parsed.length === segColCount) return parsed;
                }
            } catch { /* ignore */ }
        }
        return Array(segColCount).fill(90);
    });

    // セグメント列数が変わったら幅をリセット
    useEffect(() => {
        if (segColCount > 0 && segWidths.length !== segColCount) {
            setSegWidths(Array(segColCount).fill(90));
        }
    }, [segColCount, segWidths.length]);

    // セグメント列幅永続化
    useEffect(() => {
        if (segColCount > 0) {
            try {
                localStorage.setItem("seg-col-widths", JSON.stringify(segWidths));
            } catch { /* ignore */ }
        }
    }, [segWidths, segColCount]);

    const segDragState = useRef<{ colIndex: number; startX: number; startWidth: number } | null>(null);
    const handleSegResizeStart = useCallback((colIndex: number, e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        segDragState.current = { colIndex, startX: e.clientX, startWidth: segWidths[colIndex] ?? 90 };

        const onMove = (ev: MouseEvent) => {
            if (!segDragState.current) return;
            const diff = ev.clientX - segDragState.current.startX;
            const newW = Math.max(24, segDragState.current.startWidth + diff);
            setSegWidths((prev) => {
                const next = [...prev];
                next[segDragState.current!.colIndex] = newW;
                return next;
            });
        };
        const onUp = () => {
            segDragState.current = null;
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
    }, [segWidths]);

    // KPI列幅管理 (3列固定)
    const [kpiWidths, setKpiWidths] = useState<number[]>(() => {
        if (typeof window !== "undefined") {
            try {
                const saved = localStorage.getItem("kpi-col-widths");
                if (saved) {
                    const parsed = JSON.parse(saved) as number[];
                    if (parsed.length === 3) return parsed;
                }
            } catch { /* ignore */ }
        }
        return [90, 90, 90];
    });
    useEffect(() => {
        try { localStorage.setItem("kpi-col-widths", JSON.stringify(kpiWidths)); } catch { /* ignore */ }
    }, [kpiWidths]);

    const kpiDragState = useRef<{ colIndex: number; startX: number; startWidth: number } | null>(null);
    const handleKpiResizeStart = useCallback((colIndex: number, e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        kpiDragState.current = { colIndex, startX: e.clientX, startWidth: kpiWidths[colIndex] ?? 90 };
        const onMove = (ev: MouseEvent) => {
            if (!kpiDragState.current) return;
            const diff = ev.clientX - kpiDragState.current.startX;
            const newW = Math.max(24, kpiDragState.current.startWidth + diff);
            setKpiWidths((prev) => { const next = [...prev]; next[kpiDragState.current!.colIndex] = newW; return next; });
        };
        const onUp = () => {
            kpiDragState.current = null;
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
    }, [kpiWidths]);

    return { segWidths, kpiWidths, handleSegResizeStart, handleKpiResizeStart };
}
