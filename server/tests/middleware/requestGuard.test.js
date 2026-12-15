// Request guard tests (origin + content type). No database: the routes used
// here (/api/health, /api/auth/logout) never query MongoDB, and the guard
// rejects requests before any route runs.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { createTestApp, TEST_ORIGIN } = require("../helpers/testApp");

const app = createTestApp();
const logout = () => request(app).post("/api/auth/logout");

describe("origin check for state-changing requests", () => {
    test("a disallowed Origin gets 403 FORBIDDEN_ORIGIN", async () => {
        const res = await logout().set("Origin", "https://evil.example").set("Content-Type", "application/json");
        assert.equal(res.status, 403);
        assert.deepEqual(res.body, {
            error: { code: "FORBIDDEN_ORIGIN", message: "Requests from this origin are not allowed." }
        });
    });

    test('the opaque Origin "null" is rejected', async () => {
        const res = await logout().set("Origin", "null").set("Content-Type", "application/json");
        assert.equal(res.status, 403);
    });

    test("the configured client origin (Vite dev server) is allowed", async () => {
        const res = await logout().set("Origin", TEST_ORIGIN).set("Content-Type", "application/json");
        assert.equal(res.status, 204);
    });

    test("the API's own origin is allowed (same-origin deployment)", async () => {
        const res = await logout()
            .set("Host", "api.campusloop.test")
            .set("Origin", "http://api.campusloop.test")
            .set("Content-Type", "application/json");
        assert.equal(res.status, 204);
    });

    test("no Origin but Sec-Fetch-Site: cross-site is rejected", async () => {
        const res = await logout().set("Sec-Fetch-Site", "cross-site").set("Content-Type", "application/json");
        assert.equal(res.status, 403);
    });

    test("no Origin and not cross-site (curl, same-origin) is allowed", async () => {
        assert.equal((await logout().set("Content-Type", "application/json")).status, 204);
        assert.equal(
            (await logout().set("Sec-Fetch-Site", "same-origin").set("Content-Type", "application/json")).status,
            204
        );
    });

    test("PATCH and DELETE are guarded too, before authentication", async () => {
        const patch = await request(app).patch("/api/users/me").set("Origin", "https://evil.example").send({ displayName: "X" });
        assert.equal(patch.status, 403);

        const del = await request(app).delete("/api/anything").set("Origin", "https://evil.example");
        assert.equal(del.status, 403);
    });

    test("safe methods are not affected", async () => {
        const res = await request(app).get("/api/health").set("Origin", "https://evil.example");
        assert.equal(res.status, 200);
    });
});

describe("JSON-only state-changing requests", () => {
    for (const [label, contentType] of [
        ["text/plain", "text/plain"],
        ["form-urlencoded", "application/x-www-form-urlencoded"],
        ["multipart", "multipart/form-data; boundary=x"]
    ]) {
        test(`${label} is rejected with 415`, async () => {
            const res = await logout().set("Content-Type", contentType).send("a=b");
            assert.equal(res.status, 415);
            assert.equal(res.body.error.code, "UNSUPPORTED_MEDIA_TYPE");
        });
    }

    test("a missing Content-Type is rejected with 415", async () => {
        const res = await logout();
        assert.equal(res.status, 415);
    });

    test("application/json with a charset parameter is accepted", async () => {
        const res = await logout().set("Content-Type", "application/json; charset=utf-8");
        assert.equal(res.status, 204);
    });
});
