import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { apiRequest, ApiError, onSessionExpired, isAbortError } from "./api.js";
import { invalidateSession, inFlightCount } from "./session.js";

function jsonResponse(status, body) {
    return new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" }
    });
}

function recordingFetch(response) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url, init });
        return typeof response === "function" ? response(url, init) : response;
    };
    return { calls, fetchImpl };
}

describe("apiRequest", () => {
    let expired;
    beforeEach(() => {
        expired = [];
    });

    test("GET uses the relative URL, same-origin credentials and no body", async () => {
        const { calls, fetchImpl } = recordingFetch(jsonResponse(200, { ok: true }));
        const data = await apiRequest("/api/rides", { fetchImpl });
        assert.deepEqual(data, { ok: true });
        assert.equal(calls[0].url, "/api/rides");
        assert.equal(calls[0].init.method, "GET");
        assert.equal(calls[0].init.credentials, "same-origin");
        assert.equal(calls[0].init.body, undefined);
        assert.equal(calls[0].init.headers["Content-Type"], undefined);
    });

    test("mutations send JSON with a Content-Type (empty object by default)", async () => {
        const { calls, fetchImpl } = recordingFetch(() => jsonResponse(200, {}));
        await apiRequest("/api/auth/logout", { method: "POST", fetchImpl });
        assert.equal(calls[0].init.headers["Content-Type"], "application/json");
        assert.equal(calls[0].init.body, "{}");

        await apiRequest("/api/rides/x/leave", { method: "POST", body: { reason: "Plans changed." }, fetchImpl });
        assert.equal(calls[1].init.body, JSON.stringify({ reason: "Plans changed." }));
    });

    test("204 No Content resolves to null", async () => {
        const { fetchImpl } = recordingFetch(new Response(null, { status: 204 }));
        assert.equal(await apiRequest("/api/auth/logout", { method: "POST", fetchImpl }), null);
    });

    test("backend errors become ApiError with code, message and field errors", async () => {
        const { fetchImpl } = recordingFetch(
            jsonResponse(400, {
                error: { code: "VALIDATION_ERROR", message: "Invalid ride data.", details: { fields: { capacity: "Capacity must be between 2 and 6." } } }
            })
        );
        await assert.rejects(apiRequest("/api/rides", { method: "POST", body: {}, fetchImpl }), (error) => {
            assert.ok(error instanceof ApiError);
            assert.equal(error.status, 400);
            assert.equal(error.code, "VALIDATION_ERROR");
            assert.equal(error.message, "Invalid ride data.");
            assert.deepEqual(error.fields, { capacity: "Capacity must be between 2 and 6." });
            return true;
        });
    });

    test("conflict details are kept (e.g. conflictingRideId)", async () => {
        const { fetchImpl } = recordingFetch(
            jsonResponse(409, { error: { code: "SCHEDULE_CONFLICT", message: "Overlap.", details: { conflictingRideId: "abc" } } })
        );
        await assert.rejects(apiRequest("/api/rides/1/join", { method: "POST", fetchImpl }), (error) => {
            assert.equal(error.code, "SCHEDULE_CONFLICT");
            assert.equal(error.details.conflictingRideId, "abc");
            assert.deepEqual(error.fields, {});
            return true;
        });
    });

    test("a non-JSON error body (e.g. proxy 502) still gives a readable ApiError", async () => {
        const { fetchImpl } = recordingFetch(new Response("Bad Gateway", { status: 502 }));
        await assert.rejects(apiRequest("/api/rides", { fetchImpl }), (error) => {
            assert.equal(error.status, 502);
            assert.equal(error.code, "SERVER_ERROR");
            assert.match(error.message, /502/);
            return true;
        });
    });

    test("a non-JSON success body is reported as BAD_RESPONSE", async () => {
        const { fetchImpl } = recordingFetch(new Response("<html>", { status: 200 }));
        await assert.rejects(apiRequest("/api/rides", { fetchImpl }), (error) => error.code === "BAD_RESPONSE");
    });

    test("network failures become NETWORK_ERROR", async () => {
        const fetchImpl = async () => {
            throw new TypeError("Failed to fetch");
        };
        await assert.rejects(apiRequest("/api/rides", { fetchImpl }), (error) => {
            assert.equal(error.code, "NETWORK_ERROR");
            assert.equal(error.status, 0);
            return true;
        });
    });

    test("aborting via the caller's signal rejects with an AbortError", async () => {
        const controller = new AbortController();
        const fetchImpl = (url, init) =>
            new Promise((resolve, reject) => {
                init.signal.addEventListener("abort", () => {
                    const error = new Error("aborted");
                    error.name = "AbortError";
                    reject(error);
                });
            });
        const pending = apiRequest("/api/rides", { signal: controller.signal, fetchImpl });
        controller.abort();
        await assert.rejects(pending, (error) => isAbortError(error));
        assert.equal(inFlightCount(), 0, "the request is unregistered");
    });

    test("401 UNAUTHENTICATED on an authenticated call reports an expired session", async () => {
        const unsubscribe = onSessionExpired((error) => expired.push(error.code));
        const { fetchImpl } = recordingFetch(jsonResponse(401, { error: { code: "UNAUTHENTICATED", message: "Session is invalid or has expired." } }));
        await assert.rejects(apiRequest("/api/me/rides", { fetchImpl }), (error) => error.code === "UNAUTHENTICATED");
        unsubscribe();
        assert.deepEqual(expired, ["UNAUTHENTICATED"]);
    });

    test("INVALID_CREDENTIALS during login is not treated as session expiry", async () => {
        const unsubscribe = onSessionExpired((error) => expired.push(error.code));
        const { fetchImpl } = recordingFetch(jsonResponse(401, { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } }));
        await assert.rejects(apiRequest("/api/auth/login", { method: "POST", body: {}, fetchImpl }), (error) => error.code === "INVALID_CREDENTIALS");
        unsubscribe();
        assert.deepEqual(expired, []);
    });

    test("skipSessionExpiry calls (e.g. the initial /me check) never report expiry", async () => {
        const unsubscribe = onSessionExpired((error) => expired.push(error.code));
        const { fetchImpl } = recordingFetch(jsonResponse(401, { error: { code: "UNAUTHENTICATED", message: "No session." } }));
        await assert.rejects(apiRequest("/api/auth/me", { skipSessionExpiry: true, fetchImpl }));
        unsubscribe();
        assert.deepEqual(expired, []);
    });
});

describe("session changes and in-flight requests", () => {
    test("invalidating the session aborts in-flight requests", async () => {
        const fetchImpl = (url, init) =>
            new Promise((resolve, reject) => {
                init.signal.addEventListener("abort", () => {
                    const error = new Error("aborted");
                    error.name = "AbortError";
                    reject(error);
                });
            });
        const pending = apiRequest("/api/rides/abc", { fetchImpl });
        assert.equal(inFlightCount(), 1);
        invalidateSession();
        await assert.rejects(pending, (error) => isAbortError(error));
        assert.equal(inFlightCount(), 0);
    });

    test("a response that arrives after the session changed is discarded", async () => {
        let release;
        // This fake fetch ignores abort and resolves later with private data.
        const fetchImpl = () =>
            new Promise((resolve) => {
                release = () => resolve(jsonResponse(200, { ride: { private: { pickupInstructions: "secret" } }, privateAccess: true }));
            });
        const pending = apiRequest("/api/rides/abc", { fetchImpl });
        invalidateSession(); // e.g. logout
        release();
        await assert.rejects(pending, (error) => isAbortError(error));
    });
});
