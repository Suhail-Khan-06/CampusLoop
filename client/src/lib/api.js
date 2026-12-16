// Central API helper. Every request:
//   - uses a relative /api URL and same-origin credentials (the session cookie);
//   - sends JSON (with Content-Type) for mutations;
//   - turns { error: { code, message, details } } into an ApiError with field errors;
//   - is aborted when the session changes, and its response is discarded if the
//     session changed while it was in flight (see session.js).
// Only 401 UNAUTHENTICATED on an authenticated call reports an expired session;
// INVALID_CREDENTIALS from a failed login is an ordinary error.

import { currentEpoch, registerController } from "./session.js";

export class ApiError extends Error {
    constructor({ status, code, message, fields = {}, details }) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.code = code;
        this.fields = fields;
        this.details = details;
    }
}

export function isAbortError(error) {
    return error?.name === "AbortError";
}

function abortError(message = "The request was cancelled.") {
    const error = new Error(message);
    error.name = "AbortError";
    return error;
}

const sessionExpiredListeners = new Set();

/** Subscribe to "the session has expired"; returns an unsubscribe function. */
export function onSessionExpired(listener) {
    sessionExpiredListeners.add(listener);
    return () => sessionExpiredListeners.delete(listener);
}

const NETWORK_MESSAGE = "Could not reach CampusLoop. Check your connection and that the server is running.";

/**
 * @param {string} path e.g. "/api/rides"
 * @param {object} [options]
 * @param {string} [options.method="GET"]
 * @param {object} [options.body] JSON body for mutations (defaults to {})
 * @param {AbortSignal} [options.signal]
 * @param {boolean} [options.skipSessionExpiry] true for calls where 401 does not mean "your session expired"
 * @param {typeof fetch} [options.fetchImpl] injectable for tests
 */
export async function apiRequest(path, { method = "GET", body, signal, skipSessionExpiry = false, fetchImpl } = {}) {
    const doFetch = fetchImpl ?? globalThis.fetch;
    const startEpoch = currentEpoch();
    const controller = new AbortController();
    const unregister = registerController(controller);
    const forwardAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener("abort", forwardAbort, { once: true });
    }

    const upper = method.toUpperCase();
    const init = { method: upper, credentials: "same-origin", headers: { Accept: "application/json" }, signal: controller.signal };
    if (upper !== "GET" && upper !== "HEAD") {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body ?? {});
    }

    try {
        let response;
        let text = "";
        try {
            response = await doFetch(path, init);
            if (response.status !== 204) text = await response.text();
        } catch (error) {
            if (isAbortError(error) || controller.signal.aborted) throw abortError();
            throw new ApiError({ status: 0, code: "NETWORK_ERROR", message: NETWORK_MESSAGE });
        }

        // A response from a session that has since ended is never used.
        if (currentEpoch() !== startEpoch || controller.signal.aborted) {
            throw abortError("The session changed while the request was in flight.");
        }

        let data = null;
        let parsed = true;
        if (text) {
            try {
                data = JSON.parse(text);
            } catch {
                parsed = false;
            }
        }

        if (!response.ok) {
            const error = parsed ? data?.error : null;
            const apiError = new ApiError({
                status: response.status,
                code: error?.code ?? (response.status >= 500 ? "SERVER_ERROR" : "HTTP_ERROR"),
                message: error?.message ?? `The server responded with status ${response.status}.`,
                fields: error?.details?.fields ?? {},
                details: error?.details
            });
            if (response.status === 401 && apiError.code === "UNAUTHENTICATED" && !skipSessionExpiry) {
                for (const listener of sessionExpiredListeners) listener(apiError);
            }
            throw apiError;
        }

        if (!parsed) {
            throw new ApiError({ status: response.status, code: "BAD_RESPONSE", message: "The server returned an unexpected response." });
        }
        return data; // null for 204 / empty bodies
    } finally {
        unregister();
        signal?.removeEventListener("abort", forwardAbort);
    }
}

/** A user-facing message for any error thrown by apiRequest. */
export function errorMessage(error, fallback = "Something went wrong. Please try again.") {
    if (error instanceof ApiError) return error.message || fallback;
    return fallback;
}
