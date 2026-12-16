// Authentication integration tests against an isolated in-memory MongoDB
// replica set (see tests/helpers/testDb.js). Never touches Atlas.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const { startTestDatabase } = require("../helpers/testDb");
const {
    TEST_JWT_SECRET,
    TEST_ORIGIN,
    createTestApp,
    getSessionSetCookie,
    getSessionToken,
    sessionCookieHeader
} = require("../helpers/testApp");
const { User } = require("../../src/modules/users/user.model");
const { obtainRegistrationProof, registerVerified } = require("../helpers/verifiedRegistration");

const validUser = Object.freeze({
    displayName: "Asha Nair",
    email: "asha@iiitkottayam.ac.in",
    password: "correct horse battery"
});

let db;
let app;

before(async () => {
    db = await startTestDatabase();
    app = createTestApp();
});

after(async () => {
    await db?.stop();
});

beforeEach(async () => {
    await db.clear();
});

// Registration now always goes through email verification (fake mailer).
const register = (body, target = app) => registerVerified(target, body);
// The raw endpoint, without obtaining a proof first.
const rawRegister = (body, target = app) => request(target).post("/api/auth/register").send(body);
const login = (body, target = app) => request(target).post("/api/auth/login").send(body);

/** Response bodies must never contain a password hash, the word passwordHash, or the JWT. */
function assertNoSecrets(res, token) {
    assert.doesNotMatch(res.text, /passwordHash/);
    assert.doesNotMatch(res.text, /\$2[aby]\$\d\d\$/);
    if (token) assert.equal(res.text.includes(token), false, "JWT must not appear in the body");
}

describe("isolated test database", () => {
    test("is a local in-memory replica set, not Atlas", () => {
        assert.match(db.uri, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
        assert.match(db.uri, /replicaSet=/);
        assert.equal(mongoose.connection.readyState, 1);
    });

    test("the unique email index really exists in the database", async () => {
        const indexes = await User.collection.indexes();
        const emailIndex = indexes.find((index) => index.key.email === 1);
        assert.ok(emailIndex, "email index missing");
        assert.equal(emailIndex.unique, true);
    });

    test("the database itself rejects a duplicate email (bypassing the API)", async () => {
        const doc = { displayName: "One", email: "dup@example.com", passwordHash: "x", scheduleVersion: 0 };
        await User.collection.insertOne({ ...doc });
        await assert.rejects(User.collection.insertOne({ ...doc }), (error) => error.code === 11000);
    });
});

describe("POST /api/auth/register", () => {
    test("creates the user, hashes the password and starts a session", async () => {
        const res = await register({ ...validUser, contact: " 98765 43210 " });

        assert.equal(res.status, 201);
        assert.equal(res.body.user.displayName, "Asha Nair");
        assert.equal(res.body.user.email, "asha@iiitkottayam.ac.in");
        assert.equal(res.body.user.contact, "98765 43210");
        assert.match(res.body.user.id, /^[a-f0-9]{24}$/);
        assert.deepEqual(
            Object.keys(res.body.user).sort(),
            ["contact", "createdAt", "displayName", "email", "id", "updatedAt"]
        );

        const token = getSessionToken(res);
        assert.ok(token, "session cookie set");
        assertNoSecrets(res, token);
        assert.equal(res.text.includes(validUser.password), false, "plaintext password not echoed");

        const stored = await User.findOne({ email: validUser.email }).select("+passwordHash").lean();
        assert.notEqual(stored.passwordHash, validUser.password);
        assert.match(stored.passwordHash, /^\$2[aby]\$10\$/, "bcrypt hash with cost factor 10");
        assert.equal(await bcrypt.compare(validUser.password, stored.passwordHash), true);
        assert.equal(stored.scheduleVersion, 0);
        assert.equal("password" in stored, false, "no plaintext password field stored");
    });

    test("stores the email trimmed and lowercased", async () => {
        const res = await register({ ...validUser, email: "  Asha@IIITKottayam.AC.IN " });
        assert.equal(res.status, 201);
        assert.equal(res.body.user.email, "asha@iiitkottayam.ac.in");
        assert.equal(await User.countDocuments({ email: "asha@iiitkottayam.ac.in" }), 1);
    });

    test("invalid input returns 400 VALIDATION_ERROR with field details and creates nothing", async () => {
        const res = await rawRegister({ displayName: "A", email: "nope", password: "short" });

        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, "VALIDATION_ERROR");
        assert.ok(res.body.error.details.fields.displayName);
        assert.ok(res.body.error.details.fields.email);
        assert.ok(res.body.error.details.fields.password);
        assert.ok(res.body.error.details.fields.registrationProof, "a proof of email ownership is required");
        assert.equal(getSessionSetCookie(res), undefined);
        assert.equal(await User.countDocuments(), 0);
    });

    test("client-supplied internal fields are rejected", async () => {
        const res = await register({ ...validUser, passwordHash: "$2b$10$fake", scheduleVersion: 99, emailVerifiedAt: "2020-01-01", isDemo: true });

        assert.equal(res.status, 400);
        assert.equal(res.body.error.details.fields.passwordHash, "Unknown field.");
        assert.equal(res.body.error.details.fields.scheduleVersion, "Unknown field.");
        assert.equal(res.body.error.details.fields.emailVerifiedAt, "Unknown field.");
        assert.equal(res.body.error.details.fields.isDemo, "Unknown field.");
        assert.equal(await User.countDocuments(), 0);
    });

    test("a duplicate email after normalisation returns 409 EMAIL_TAKEN", async () => {
        // A proof is obtained, then an account for the same address appears
        // (e.g. a concurrent registration that finished first).
        const registrationProof = await obtainRegistrationProof(app, "  Asha@IIITKottayam.ac.in ");
        await User.create({ displayName: "First", email: "asha@iiitkottayam.ac.in", passwordHash: "x", emailVerifiedAt: new Date() });

        const res = await rawRegister({ ...validUser, displayName: "Someone Else", email: "  asha@IIITKOTTAYAM.AC.IN ", registrationProof });

        assert.equal(res.status, 409);
        assert.deepEqual(res.body, {
            error: { code: "EMAIL_TAKEN", message: "An account with this email already exists." }
        });
        assert.equal(getSessionSetCookie(res), undefined);
        assert.equal(await User.countDocuments({ email: "asha@iiitkottayam.ac.in" }), 1);
    });

    test("concurrent registrations with the same email and proof: exactly one succeeds", async () => {
        const registrationProof = await obtainRegistrationProof(app, "race@iiitkottayam.ac.in");
        const variants = ["race@iiitkottayam.ac.in", "RACE@iiitkottayam.ac.in", " race@IIITKOTTAYAM.ac.in", "Race@IiitKottayam.Ac.In", "race@iiitkottayam.ac.in "];

        const responses = await Promise.all(
            variants.map((email, i) => rawRegister({ ...validUser, displayName: `Racer ${i}`, email, registrationProof }))
        );

        const statuses = responses.map((res) => res.status).sort();
        assert.deepEqual(statuses, [201, 400, 400, 400, 400]);
        for (const res of responses.filter((r) => r.status === 400)) {
            assert.equal(res.body.error.code, "REGISTRATION_PROOF_INVALID");
        }
        assert.equal(await User.countDocuments({ email: "race@iiitkottayam.ac.in" }), 1);
    });
});

describe("POST /api/auth/login", () => {
    beforeEach(async () => {
        assert.equal((await register(validUser)).status, 201);
    });

    test("correct credentials return 200, the account and a session cookie", async () => {
        const res = await login({ email: validUser.email, password: validUser.password });

        assert.equal(res.status, 200);
        assert.equal(res.body.user.email, validUser.email);
        const token = getSessionToken(res);
        assert.ok(token);
        assertNoSecrets(res, token);
    });

    test("email is normalised before lookup", async () => {
        const res = await login({ email: "  ASHA@IIITKottayam.ac.in ", password: validUser.password });
        assert.equal(res.status, 200);
    });

    test("wrong password and unknown email get the identical generic 401", async () => {
        const wrongPassword = await login({ email: validUser.email, password: "wrong password!" });
        const unknownEmail = await login({ email: "nobody@iiitkottayam.ac.in", password: validUser.password });

        const expected = { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } };
        assert.equal(wrongPassword.status, 401);
        assert.equal(unknownEmail.status, 401);
        assert.deepEqual(wrongPassword.body, expected);
        assert.deepEqual(unknownEmail.body, expected);
        assert.equal(getSessionSetCookie(wrongPassword), undefined);
        assert.equal(getSessionSetCookie(unknownEmail), undefined);
    });

    test("password is compared exactly (not trimmed)", async () => {
        const res = await login({ email: validUser.email, password: ` ${validUser.password} ` });
        assert.equal(res.status, 401);
    });

    test("malformed login requests return 400 VALIDATION_ERROR", async () => {
        const missing = await login({ email: validUser.email });
        assert.equal(missing.status, 400);
        assert.ok(missing.body.error.details.fields.password);

        const wrongType = await login({ email: ["a"], password: 12345678 });
        assert.equal(wrongType.status, 400);

        const extra = await login({ email: validUser.email, password: validUser.password, role: "admin" });
        assert.equal(extra.status, 400);
        assert.equal(extra.body.error.details.fields.role, "Unknown field.");
    });

    test("regression: passwords over 72 bytes are rejected at login, not truncated by bcrypt", async () => {
        const password72 = "p".repeat(64) + "€€" + "zz"; // 64 + 2×3 + 2 = 72 bytes
        assert.equal(Buffer.byteLength(password72, "utf8"), 72);
        const email = "bytes@iiitkottayam.ac.in";
        assert.equal((await register({ ...validUser, email, password: password72 })).status, 201);

        // Premise: bcrypt alone WOULD accept the longer password, because it
        // only looks at the first 72 bytes.
        const stored = await User.findOne({ email }).select("+passwordHash").lean();
        assert.equal(await bcrypt.compare(password72 + "anything", stored.passwordHash), true);

        // The API must not.
        const tooLong = await login({ email, password: password72 + "anything" });
        assert.equal(tooLong.status, 401);
        assert.equal(tooLong.body.error.code, "INVALID_CREDENTIALS");
        assert.equal(getSessionSetCookie(tooLong), undefined);

        const exact = await login({ email, password: password72 });
        assert.equal(exact.status, 200);
    });
});

describe("session cookie attributes", () => {
    test("development: HttpOnly, SameSite=Lax, Path=/, 24h, not Secure", async () => {
        const res = await register(validUser);
        const cookie = getSessionSetCookie(res);

        assert.match(cookie, /;\s*HttpOnly/i);
        assert.match(cookie, /;\s*SameSite=Lax/i);
        assert.match(cookie, /;\s*Path=\/(;|$)/);
        assert.match(cookie, /;\s*Max-Age=86400/);
        assert.doesNotMatch(cookie, /;\s*Secure/i);
    });

    test("production configuration adds Secure", async () => {
        const secureApp = createTestApp({ cookieSecure: true });
        const res = await register(validUser, secureApp);
        assert.match(getSessionSetCookie(res), /;\s*Secure/i);
    });

    test("the token is HS256, expires 24h after issue and names the user", async () => {
        const res = await register(validUser);
        const token = getSessionToken(res);
        const header = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString());
        const payload = jwt.verify(token, TEST_JWT_SECRET, { algorithms: ["HS256"] });

        assert.equal(header.alg, "HS256");
        assert.equal(payload.exp - payload.iat, 24 * 60 * 60);
        assert.equal(payload.sub, res.body.user.id);
    });
});

describe("GET /api/auth/me and requireAuth", () => {
    let userId;
    let token;

    beforeEach(async () => {
        const res = await register(validUser);
        userId = res.body.user.id;
        token = getSessionToken(res);
    });

    const me = (cookie) => {
        const req = request(app).get("/api/auth/me");
        return cookie ? req.set("Cookie", cookie) : req;
    };

    function assertUnauthenticated(res) {
        assert.equal(res.status, 401);
        assert.equal(res.body.error.code, "UNAUTHENTICATED");
    }

    test("returns the signed-in user's own account", async () => {
        const res = await me(sessionCookieHeader(token));
        assert.equal(res.status, 200);
        assert.equal(res.body.user.id, userId);
        assert.equal(res.body.user.email, validUser.email);
        assertNoSecrets(res, token);
    });

    test("works through a cookie-keeping client (agent)", async () => {
        const agent = request.agent(app);
        await agent.post("/api/auth/login").send({ email: validUser.email, password: validUser.password }).expect(200);
        const res = await agent.get("/api/auth/me");
        assert.equal(res.status, 200);
    });

    test("missing cookie → 401", async () => {
        const res = await me();
        assertUnauthenticated(res);
        assert.equal(res.body.error.message, "Authentication required.");
    });

    test("garbage token → 401", async () => {
        assertUnauthenticated(await me(sessionCookieHeader("not.a.jwt")));
    });

    test("token signed with a different secret → 401", async () => {
        const forged = jwt.sign({ sub: userId }, "a-completely-different-secret-value-1234567890", { algorithm: "HS256", expiresIn: 60 });
        assertUnauthenticated(await me(sessionCookieHeader(forged)));
    });

    test('unsigned token with alg "none" → 401', async () => {
        const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
        const now = Math.floor(Date.now() / 1000);
        const unsigned = `${encode({ alg: "none", typ: "JWT" })}.${encode({ sub: userId, iat: now, exp: now + 3600 })}.`;
        assertUnauthenticated(await me(sessionCookieHeader(unsigned)));
    });

    test("token using another algorithm (HS512) with the right secret → 401", async () => {
        const hs512 = jwt.sign({ sub: userId }, TEST_JWT_SECRET, { algorithm: "HS512", expiresIn: 60 });
        assertUnauthenticated(await me(sessionCookieHeader(hs512)));
    });

    test("expired token → 401", async () => {
        const now = Math.floor(Date.now() / 1000);
        const expired = jwt.sign({ sub: userId, iat: now - 90000, exp: now - 60 }, TEST_JWT_SECRET, { algorithm: "HS256" });
        assertUnauthenticated(await me(sessionCookieHeader(expired)));
    });

    test("token whose subject is not an ObjectId → 401", async () => {
        const bad = jwt.sign({ sub: "admin" }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: 60 });
        assertUnauthenticated(await me(sessionCookieHeader(bad)));
    });

    test("valid token for a user that no longer exists → 401", async () => {
        await User.deleteOne({ _id: userId });
        assertUnauthenticated(await me(sessionCookieHeader(token)));
    });
});

describe("POST /api/auth/logout", () => {
    test("clears the cookie with the same attributes, after which /me is 401", async () => {
        const agent = request.agent(app);
        const registrationProof = await obtainRegistrationProof(app, validUser.email);
        await agent.post("/api/auth/register").send({ ...validUser, registrationProof }).expect(201);
        await agent.get("/api/auth/me").expect(200);

        const res = await agent.post("/api/auth/logout").set("Content-Type", "application/json");

        assert.equal(res.status, 204);
        assert.equal(res.text, "");
        const cleared = getSessionSetCookie(res);
        assert.match(cleared, /^campusloop_session=;/);
        assert.match(cleared, /Expires=Thu, 01 Jan 1970/);
        assert.match(cleared, /;\s*HttpOnly/i);
        assert.match(cleared, /;\s*SameSite=Lax/i);
        assert.match(cleared, /;\s*Path=\//);

        await agent.get("/api/auth/me").expect(401);
    });

    test("works without a session (idempotent)", async () => {
        const res = await request(app).post("/api/auth/logout").set("Content-Type", "application/json");
        assert.equal(res.status, 204);
    });

    test("documents the limitation: logout does NOT revoke an already-issued JWT", async () => {
        const res = await register(validUser);
        const token = getSessionToken(res);

        await request(app).post("/api/auth/logout").set("Content-Type", "application/json").set("Cookie", sessionCookieHeader(token)).expect(204);

        // A copy of the old token still works until it expires (24h).
        const reused = await request(app).get("/api/auth/me").set("Cookie", sessionCookieHeader(token));
        assert.equal(reused.status, 200);
    });
});

describe("request protections on auth routes", () => {
    test("a disallowed Origin is rejected before anything is created", async () => {
        const res = await request(app).post("/api/auth/register").set("Origin", "https://evil.example").send(validUser);
        assert.equal(res.status, 403);
        assert.equal(res.body.error.code, "FORBIDDEN_ORIGIN");
        assert.equal(await User.countDocuments(), 0);
    });

    test("a form-encoded login is rejected with 415", async () => {
        const res = await request(app)
            .post("/api/auth/login")
            .type("form")
            .send({ email: validUser.email, password: validUser.password });
        assert.equal(res.status, 415);
        assert.equal(res.body.error.code, "UNSUPPORTED_MEDIA_TYPE");
    });

    test("the Vite dev origin is accepted", async () => {
        const registrationProof = await obtainRegistrationProof(app, validUser.email);
        const res = await request(app).post("/api/auth/register").set("Origin", TEST_ORIGIN).send({ ...validUser, registrationProof });
        assert.equal(res.status, 201);
    });
});

describe("rate limiting", () => {
    test("too many failed logins return 429 RATE_LIMITED", async () => {
        const limitedApp = createTestApp({ rateLimit: { login: { limit: 2 }, register: { limit: 1000 } } });
        assert.equal((await register(validUser, limitedApp)).status, 201);

        const attempt = () => login({ email: validUser.email, password: "wrong password!" }, limitedApp);
        assert.equal((await attempt()).status, 401);
        assert.equal((await attempt()).status, 401);
        const blocked = await attempt();

        assert.equal(blocked.status, 429);
        assert.equal(blocked.body.error.code, "RATE_LIMITED");
    });

    test("successful logins do not count towards the login limit", async () => {
        const limitedApp = createTestApp({ rateLimit: { login: { limit: 2 }, register: { limit: 1000 } } });
        assert.equal((await register(validUser, limitedApp)).status, 201);

        for (let i = 0; i < 4; i++) {
            const res = await login({ email: validUser.email, password: validUser.password }, limitedApp);
            assert.equal(res.status, 200, `attempt ${i + 1}`);
        }
    });

    test("too many registrations return 429 RATE_LIMITED", async () => {
        const limitedApp = createTestApp({ rateLimit: { login: { limit: 1000 }, register: { limit: 1 } } });
        assert.equal((await register(validUser, limitedApp)).status, 201);

        const res = await register({ ...validUser, email: "second@iiitkottayam.ac.in" }, limitedApp);
        assert.equal(res.status, 429);
        assert.equal(res.body.error.code, "RATE_LIMITED");
    });
});
