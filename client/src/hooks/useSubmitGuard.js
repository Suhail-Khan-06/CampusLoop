import { useCallback, useEffect, useRef, useState } from "react";
import { createSubmitGuard } from "../lib/session.js";

/**
 * Prevents duplicate mutation submissions (double clicks, repeated Enter).
 * Returns [busy, run]: `busy` disables the button; run(fn) ignores calls made
 * while a previous one is still in flight.
 */
export function useSubmitGuard() {
    const guardRef = useRef(null);
    if (guardRef.current === null) guardRef.current = createSubmitGuard();
    const mounted = useRef(true);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    const run = useCallback(async (fn) => {
        if (guardRef.current.busy) return { skipped: true };
        setBusy(true);
        try {
            return await guardRef.current.run(fn);
        } finally {
            if (mounted.current) setBusy(false);
        }
    }, []);

    return [busy, run];
}
