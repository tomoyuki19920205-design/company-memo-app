import { useRef, useCallback, useEffect, useLayoutEffect, useMemo, type MutableRefObject } from "react";

export function useViewerUndo(userId: string | undefined, ticker: string, generation: number,
                              request: MutableRefObject<number>) {
    const scope = useMemo(() => ({ userId, ticker, generation }), [userId, ticker, generation]);
    const active = useRef<typeof scope | null>(null);
    const history = useRef<{ scope: typeof scope; label: string; restore: () => void | false }[]>([]);
    useLayoutEffect(() => {
        active.current = scope;
        return () => { active.current = null; history.current = []; };
    }, [scope]);

    // A new request invalidates even closures still awaiting a network response.
    const isCurrent = useCallback(() => !!scope.userId && !!scope.ticker &&
        active.current === scope && request.current === scope.generation, [scope, request]);
    const pushUndo = useCallback((label: string, restore: () => void | false) => {
        if (!isCurrent()) return;
        history.current.push({ scope, label, restore });
        if (history.current.length > 50) history.current.shift();
    }, [scope, isCurrent]);
    const handleUndo = useCallback(() => {
        if (!isCurrent()) return;
        const entry = history.current.pop();
        if (entry?.scope === scope && isCurrent() && entry.restore() === false) history.current.push(entry);
    }, [scope, isCurrent]);

    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing || event.shiftKey ||
                !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z") return;
            const target = event.target;
            if (target instanceof HTMLElement && (target.isContentEditable ||
                target.closest("input,textarea,select,[role=textbox]"))) return;
            if (!history.current.length || !isCurrent()) return;
            event.preventDefault();
            handleUndo();
        };
        document.addEventListener("keydown", handler);
        return () => document.removeEventListener("keydown", handler);
    }, [handleUndo, isCurrent]);

    return { pushUndo, handleUndo, isCurrent };
}
