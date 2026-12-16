import { useCallback, useEffect, useState } from "react";
import { locations as locationsApi } from "../lib/endpoints.js";
import { isAbortError } from "../lib/api.js";

// Locations are public, non-personal data, so one copy is cached per page load.
let cache = null;

/** GET /api/locations → { status, data: { campusLocationId, locations, guidance }, error, retry } */
export function useLocations() {
    const [state, setState] = useState(() => (cache ? { status: "ready", data: cache, error: null } : { status: "loading", data: null, error: null }));
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (cache) return undefined;
        const controller = new AbortController();
        setState({ status: "loading", data: null, error: null });
        locationsApi
            .list(controller.signal)
            .then((data) => {
                const predefined = data.locations.filter((l) => !l.requiresCustomName);
                cache = { ...data, predefined };
                setState({ status: "ready", data: cache, error: null });
            })
            .catch((error) => {
                if (!isAbortError(error)) setState({ status: "error", data: null, error });
            });
        return () => controller.abort();
    }, [attempt]);

    const retry = useCallback(() => setAttempt((n) => n + 1), []);
    return { ...state, retry };
}
