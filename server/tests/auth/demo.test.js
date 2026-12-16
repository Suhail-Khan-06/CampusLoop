// Reviewer demo mode: off by default, never in production, local only, isolated.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const request = require("supertest");

const { startTestDatabase } = require("../helpers/testDb");
const { createTestApp, getSessionToken, sessionCookieHeader } = require("../helpers/testApp");
const { createApp } = require("../../src/app");
const {
    DEMO_ACCOUNTS,
    isLoopbackAddress,
    isDirectLocalRequest,
    isLoopbackHost,
    seedDemoAccounts
} = require("../../src/modules/auth/demo");
const { User } = require("../../src/modules/users/user.model");

describe("loopback checks (unit)", () => {
    test("loopback addresses", () => {
        for (const a of ["127.0.0.1", "127.1.2.3", "::1", "::ffff:127.0.0.1"]) assert.equal(isLoopbackAddress(a), true, a);
        for (const a of ["10.0.0.5", "192.168.1.10", "::ffff:10.0.0.5", "fe80::1", "0.0.0.0", "", undefined, "127.0.0.1.evil"]) {
            assert.equal(isLoopbackAddress(a), false, String(a));
        }
    });

    const local = { localAddress: "127.0.0.1", remoteAddress: "127.0.0.1" };

    test("a direct loopback request is local", () => {
        assert.equal(isDirectLocalRequest({ headers: {}, socket: local }), true);
    });

    test("a request that arrived on a non-loopback interface is refused, whatever the peer", () => {
        assert.equal(isDirectLocalRequest({ headers: {}, socket: { localAddress: "192.168.1.10", remoteAddress: "127.0.0.1" } }), false);
    });

    test("a remote peer is refused", () => {
        assert.equal(isDirectLocalRequest({ headers: {}, socket: { localAddress: "127.0.0.1", remoteAddress: "10.0.0.7" } }), false);
    });

    test("only loopback Host names are accepted (DNS rebinding)", () => {
        for (const h of ["127.0.0.1:5000", "localhost:5000", "LOCALHOST:5173", "localhost", "[::1]:5000", "127.0.0.1"]) {
            assert.equal(isLoopbackHost(h), true, h);
        }
        for (const h of ["evil.example:5000", "localhost.evil.example:5000", "127.0.0.1.nip.io:5000", "192.168.1.10:5000", "", undefined, "[::1"]) {
            assert.equal(isLoopbackHost(h), false, String(h));
        }
    });

    for (const header of ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"]) {
        test(`a request relayed by a proxy (${header}) is refused even from loopback`, () => {
            assert.equal(isDirectLocalRequest({ headers: { [header]: "203.0.113.9" }, socket: local }), false);
        });
    }
});

describe("demo mode can never run in production", () => {
    test("createApp refuses demoMode in production", () => {
        assert.throws(() => createApp({ demoMode: true, nodeEnv: "production", jwtSecret: "x" }), /cannot be enabled in production/);
    });

    test("the demo entry point exits before loading anything when NODE_ENV=production", () => {
        const result = spawnSync(process.execPath, [path.join(__dirname, "../../src/demo.js")], {
            env: { ...process.env, NODE_ENV: "production" },
            encoding: "utf8",
            timeout: 20000
        });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /cannot run in production/);
    });
});

describe("demo mode over HTTP", () => {
    let db;
    before(async () => {
        db = await startTestDatabase();
    });
    after(async () => {
        await db?.stop();
    });
    beforeEach(async () => {
        await db.clear();
        await seedDemoAccounts();
    });

    test("off by default: no demo-login route and no demo accounts listed", async () => {
        const app = createTestApp();
        const login = await request(app).post("/api/auth/demo-login").send({ accountId: "asha" });
        assert.equal(login.status, 404);
        const options = await request(app).get("/api/auth/options");
        assert.equal(options.body.demoMode, false);
        assert.equal("demoAccounts" in options.body, false);
    });

    test("in demo mode, options list the fictional accounts (no emails)", async () => {
        const res = await request(createTestApp({ demoMode: true })).get("/api/auth/options");
        assert.equal(res.body.demoMode, true);
        assert.deepEqual(res.body.demoAccounts, DEMO_ACCOUNTS.map(({ id, displayName }) => ({ id, displayName })));
        assert.doesNotMatch(res.text, /@/);
    });

    test("a direct local request signs in as a demo student", async () => {
        const app = createTestApp({ demoMode: true });
        const res = await request(app).post("/api/auth/demo-login").send({ accountId: "ravi" });
        assert.equal(res.status, 200);
        assert.equal(res.body.user.displayName, "Ravi Kumar (demo)");
        const me = await request(app).get("/api/auth/me").set("Cookie", sessionCookieHeader(getSessionToken(res)));
        assert.equal(me.status, 200);
    });

    test("forwarded requests are refused (a reverse proxy cannot make remote requests look local)", async () => {
        const app = createTestApp({ demoMode: true });
        for (const header of ["X-Forwarded-For", "Forwarded", "X-Real-IP", "X-Forwarded-Host"]) {
            const res = await request(app).post("/api/auth/demo-login").set(header, "203.0.113.9").send({ accountId: "asha" });
            assert.equal(res.status, 403, header);
            assert.equal(res.body.error.code, "DEMO_LOCAL_ONLY");
        }
    });

    test("a rebinding page (foreign Host with a matching Origin) is refused on every route", async () => {
        const app = createTestApp({ demoMode: true });
        const login = await request(app)
            .post("/api/auth/demo-login")
            .set("Host", "evil.example:5000")
            .set("Origin", "http://evil.example:5000")
            .send({ accountId: "asha" });
        assert.equal(login.status, 403);
        assert.equal(login.body.error.code, "DEMO_LOCAL_ONLY");
        assert.equal(login.headers["set-cookie"], undefined);
        const options = await request(app).get("/api/auth/options").set("Host", "evil.example:5000");
        assert.equal(options.status, 403);
    });

    test("the Host check applies only in demo mode", async () => {
        const res = await request(createTestApp()).get("/api/auth/options").set("Host", "campusloop.example");
        assert.equal(res.status, 200);
    });

    test("unknown accounts and extra fields are rejected", async () => {
        const app = createTestApp({ demoMode: true });
        for (const body of [{ accountId: "admin" }, { accountId: "asha", role: "admin" }, {}, { accountId: { $ne: null } }]) {
            const res = await request(app).post("/api/auth/demo-login").send(body);
            assert.equal(res.status, 400, JSON.stringify(body));
        }
    });

    test("a demo session is refused by a server that is not in demo mode", async () => {
        const demoApp = createTestApp({ demoMode: true });
        const res = await request(demoApp).post("/api/auth/demo-login").send({ accountId: "asha" });
        const cookie = sessionCookieHeader(getSessionToken(res));
        // Same signing secret here on purpose: even then the normal server refuses demo users.
        // (The real demo server also uses its own random secret per run.)
        const normal = await request(createTestApp()).get("/api/auth/me").set("Cookie", cookie);
        assert.equal(normal.status, 401);
    });

    test("demo accounts cannot sign in with a password, and email verification is unavailable without SMTP", async () => {
        const app = createTestApp({ demoMode: true, mailer: null });
        const login = await request(app).post("/api/auth/login").send({ email: "asha@demo.campusloop.invalid", password: "anything123" });
        assert.equal(login.status, 400);
        assert.equal(login.body.error.code, "INSTITUTIONAL_EMAIL_REQUIRED");
        const code = await request(app).post("/api/auth/register/request-code").send({ email: "x@iiitkottayam.ac.in" });
        assert.equal(code.status, 503);
        assert.equal(code.body.error.code, "EMAIL_UNAVAILABLE");
    });

    test("seeded demo accounts are marked as demo and use the reserved .invalid domain", async () => {
        const users = await User.find({ isDemo: true }).lean();
        assert.equal(users.length, DEMO_ACCOUNTS.length);
        for (const u of users) assert.match(u.email, /@demo\.campusloop\.invalid$/);
    });
});
