/**
 * Explore page result handling (pure, so it can be unit-tested).
 *
 * BUG-003: the page decides "search vs browse" from the URL synchronously,
 * but the fetched results only change after an effect runs. For one render
 * right after Search (or Clear, or back/forward) the stored results belonged
 * to the PREVIOUS request, so a browse response was rendered as a search
 * response and `data.criteria.windowStart` crashed the app.
 *
 * Fix: every stored result carries the key of the request that produced it,
 * and is only rendered when that key matches the current request. Responses
 * are also checked against the documented shapes (docs/API.md) so an
 * unexpected body becomes an error state, never a crash.
 */

/** The key for the current request: the forwarded query string ("" = browse). */
export function exploreRequestKey(queryString) {
    return `explore?${queryString ?? ""}`;
}

function isIsoInstant(value) {
    return typeof value === "string" && value !== "" && !Number.isNaN(Date.parse(value));
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** `{ mode: "browse", windowEnd, rides: [] }` */
export function isBrowseResponse(data) {
    return isPlainObject(data) && data.mode === "browse" && isIsoInstant(data.windowEnd) && Array.isArray(data.rides);
}

/** `{ mode: "search", criteria: { …, windowStart, windowEnd }, rides: [] }` */
export function isSearchResponse(data) {
    return (
        isPlainObject(data) &&
        data.mode === "search" &&
        isPlainObject(data.criteria) &&
        isIsoInstant(data.criteria.windowStart) &&
        isIsoInstant(data.criteria.windowEnd) &&
        Array.isArray(data.rides)
    );
}

export const UNEXPECTED_RESPONSE_MESSAGE = "The server sent an unexpected response. Please try again.";

/**
 * What the results area should render.
 *
 * @param {{ key?: string, status: "loading"|"ready"|"error", data?: any, error?: any }} results
 * @param {string} requestKey  exploreRequestKey(...) of the CURRENT request
 * @returns {{ kind: "loading" }
 *         | { kind: "error", error }
 *         | { kind: "invalid", error: { code: "BAD_RESPONSE", message } }
 *         | { kind: "ready", mode: "browse"|"search", windowStart: string|null, windowEnd: string, rides: any[] }}
 */
export function exploreView(results, requestKey) {
    // Nothing yet, still loading, or a leftover from a different request.
    if (!results || results.status === "loading" || results.key !== requestKey) return { kind: "loading" };
    if (results.status === "error") return { kind: "error", error: results.error };

    const searching = requestKey !== exploreRequestKey("");
    const data = results.data;
    if (searching && isSearchResponse(data)) {
        return { kind: "ready", mode: "search", windowStart: data.criteria.windowStart, windowEnd: data.criteria.windowEnd, rides: data.rides };
    }
    if (!searching && isBrowseResponse(data)) {
        return { kind: "ready", mode: "browse", windowStart: null, windowEnd: data.windowEnd, rides: data.rides };
    }
    return { kind: "invalid", error: { code: "BAD_RESPONSE", message: UNEXPECTED_RESPONSE_MESSAGE } };
}
