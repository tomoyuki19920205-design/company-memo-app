import { useRef, useCallback, useEffect } from "react";

// One stack per mounted viewer. Restore callbacks retain their original save target.
export function useViewerUndo() {
    interface UndoEntry {
        label: string;
        restore: () => void;
    }
    const undoStackRef = useRef<UndoEntry[]>([]);
    const MAX_UNDO = 50;

    const pushUndo = useCallback((label: string, restore: () => void) => {
        undoStackRef.current.push({ label, restore });
        if (undoStackRef.current.length > MAX_UNDO) {
            undoStackRef.current.shift();
        }
    }, []);

    const handleUndo = useCallback(() => {
        const entry = undoStackRef.current.pop();
        if (!entry) return;
        entry.restore();
    }, []);

    // グローバル Ctrl+Z ハンドラ
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey) {
                const tag = (e.target as HTMLElement)?.tagName;
                if (tag === "INPUT" || tag === "TEXTAREA") return;
                e.preventDefault();
                handleUndo();
            }
        };
        document.addEventListener("keydown", handler);
        return () => document.removeEventListener("keydown", handler);
    }, [handleUndo]);

    return { pushUndo, handleUndo };
}
