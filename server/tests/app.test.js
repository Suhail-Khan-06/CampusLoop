// Foundation tests. None of these connect to MongoDB, so the live database
// is never touched.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const request = require("supertest");

const { createApp } = require("../src/app");
const HttpError = require("../src/utils/HttpError");
const notFound = require("../src/middleware/notFound");
const errorHandler = require("../src/middleware/errorHandler");

describe("createApp()", () => {
    const app = createApp();

    test("GET /api/health returns ok and reports the database as disconnected", async () => {
        const res = await request(app).get("/api/health");

        assert.equal(res.status, 200);
        assert.match(res.headers["content-type"], /application\/json/);
        assert.deepEqual(res.body, { status: "ok", database: "disconnected" });
    });

    test("unknown routes return a 404 NOT_FOUND error", async () => {
        const res = await request(app).get("/api/does-not-exist");

        assert.equal(res.status, 404);
        assert.equal(res.body.error.code, "NOT_FOUND");
        assert.equal(typeof res.body.error.message, "string");
        assert.equal("details" in res.body.error, false);
    });

    test("malformed JSON bodies return a 400 INVALID_JSON error", async () => {
        const res = await request(app)
            .post("/api/health")
            .set("Content-Type", "application/json")
            .send("{ not valid json");

        assert.equal(res.status, 400);
        assert.deepEqual(res.body, {
            error: { code: "INVALID_JSON", message: "Request body is not valid JSON." }
        });
    });

    test("does not advertise Express in response headers", async () => {
        const res = await request(app).get("/api/health");
        assert.equal(res.headers["x-powered-by"], undefined);
    });

    test("oversized JSON bodies return 413 PAYLOAD_TOO_LARGE", async () => {
    const res = await request(app)
        .post("/api/health")
        .send({ data: "a".repeat(101 * 1024) });

    assert.equal(res.status, 413);
    assert.deepEqual(res.body, {
        error: {
            code: "PAYLOAD_TOO_LARGE",
            message: "Request body is too large."
        }
    });
});

test("artificial error routes are not exposed", async () => {
    const routes = [
        "/http-error",
        "/http-error-details",
        "/crash",
        "/async-crash"
    ];

    for (const route of routes) {
        const res = await request(app).get(route);

        assert.equal(res.status, 404);
        assert.equal(res.body.error.code, "NOT_FOUND");
    }
});
});

// The error handler is tested on a throwaway app built here, so the real
// application never contains artificial error routes.
describe("errorHandler", () => {
    function buildTestApp() {
        const app = express();
        app.get("/http-error", () => {
            throw new HttpError(409, "RIDE_FULL", "This ride has no seats left.");
        });
        app.get("/http-error-details", () => {
            throw new HttpError(422, "VALIDATION_ERROR", "Invalid input.", {
                fields: { capacity: "Must be between 2 and 6." }
            });
        });
        app.get("/crash", () => {
            throw new Error("secret connection string mongodb+srv://user:pass@host");
        });
        app.get("/async-crash", async () => {
            throw new Error("async internal failure");
        });
        app.use(notFound);
        app.use(errorHandler);
        return app;
    }

    const app = buildTestApp();

    test("HttpError status, code and message are sent; details omitted when absent", async () => {
        const res = await request(app).get("/http-error");

        assert.equal(res.status, 409);
        assert.deepEqual(res.body, {
            error: { code: "RIDE_FULL", message: "This ride has no seats left." }
        });
    });

    test("HttpError details are included when provided", async () => {
        const res = await request(app).get("/http-error-details");

        assert.equal(res.status, 422);
        assert.deepEqual(res.body, {
            error: {
                code: "VALIDATION_ERROR",
                message: "Invalid input.",
                details: { fields: { capacity: "Must be between 2 and 6." } }
            }
        });
    });

    test("unexpected errors return a generic 500 without leaking internals", async (t) => {
        const logged = t.mock.method(console, "error", () => {});

        const res = await request(app).get("/crash");

        assert.equal(res.status, 500);
        assert.deepEqual(res.body, {
            error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." }
        });
        assert.doesNotMatch(res.text, /secret|mongodb|stack/i);
        assert.equal(logged.mock.callCount(), 1, "the real error is logged on the server");
    });

    test("errors thrown in async handlers are caught (Express 5)", async (t) => {
        t.mock.method(console, "error", () => {});

        const res = await request(app).get("/async-crash");

        assert.equal(res.status, 500);
        assert.equal(res.body.error.code, "INTERNAL_ERROR");
        assert.doesNotMatch(res.text, /async internal failure/);
    });
});
