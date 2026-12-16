// Institutional email verification through the HTTP API, against the isolated
// in-memory replica set. Uses a fake mailer: no real email is ever sent.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");

const { startTestDatabase } = require("../helpers/testDb");
const { createFakeMailer, createFakeClock } = require("../helpers/fakeMailer");
const { TEST_JWT_SECRET, createTestApp, getSessionToken, getSessionSetCookie, sessionCookieHeader } = require("../helpers/testApp");
const { obtainRegistrationProof, registerVerified } = require("../helpers/verifiedRegistration");
const { User } = require("../../src/modules/users/user.model");
const { EmailChallenge } = require("../../src/modules/auth/emailChallenge.model");
const { OTP } = require("../../src/modules/auth/auth.config");

const EMAIL = "meera.test@iiitkottayam.ac.in";
const DETAILS = Object.freeze({ displayName: "Meera Nair", password: "correct horse battery" });

let db;
before(async () => {
    db = await startTestDatabase();
});
after(async () => {
    await db?.stop();
});
beforeEach(async () => {
    await db.clear();
});

const requestCode = (app, email = EMAIL) => request(app).post("/api/auth/register/request-code").send({ email });
const verifyCode = (app, code, email = EMAIL) => request(app).post("/api/auth/register/verify-code").send({ email, code });
const registerWith = (app, registrationProof, extra = {}) =>
    request(app).post("/api/auth/register").send({ ...DETAILS, email: EMAIL, registrationProof, ...extra });
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

describe("GET /api/auth/options", () => {
    test("publishes the domain and code rules; demo mode is off", async () => {
        const res = await request(createTestApp()).get("/api/auth/options");
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, {
            institutionalDomain: "iiitkottayam.ac.in",
            otp: { length: 6, ttlSeconds: 300, resendCooldownSeconds: 60, maxAttempts: 5 },
            demoMode: false
        });
    });
});

describe("happy path", () => {
    test("request code → verify → register → signed in as a verified account", async () => {
        const app = createTestApp();
        const requested = await requestCode(app);
        assert.equal(requested.status, 202);
        assert.ok(Date.parse(requested.body.expiresAt) > Date.now());
        assert.ok(Date.parse(requested.body.resendAvailableAt) > Date.now());

        const [mail] = app.testMailer.messagesTo(EMAIL);
        assert.match(mail.text, /\b\d{6}\b/);
        assert.match(mail.text, /5 minutes/);

        const verified = await verifyCode(app, app.testMailer.latestCode(EMAIL));
        assert.equal(verified.status, 200);
        assert.match(verified.body.registrationProof, /^[A-Za-z0-9_-]{43}$/);

        const registered = await registerWith(app, verified.body.registrationProof, { contact: "98470 55555" });
        assert.equal(registered.status, 201);
        assert.equal(registered.body.user.email, EMAIL);
        assert.equal("emailVerifiedAt" in registered.body.user, false, "internal field not exposed");
        assert.equal(verified.body.proofExpiresInSeconds, OTP.proofTtlMs / 1000);

        const stored = await User.findOne({ email: EMAIL }).lean();
        assert.ok(stored.emailVerifiedAt instanceof Date);
        assert.equal(stored.isDemo, false);

        const me = await request(app).get("/api/auth/me").set("Cookie", sessionCookieHeader(getSessionToken(registered)));
        assert.equal(me.status, 200);
    });
});

describe("relative durations (clients with a wrong clock)", () => {
    test("request-code returns durations measured on the server's clock, whatever the client's clock says", async () => {
        const clock = createFakeClock(new Date("2030-01-01T00:00:00Z")); // far from the real time
        const app = createTestApp({ clock });
        const res = await requestCode(app);
        assert.equal(res.status, 202);
        assert.equal(res.body.expiresInSeconds, OTP.ttlMs / 1000);
        assert.equal(res.body.resendAvailableInSeconds, OTP.resendCooldownMs / 1000);
        assert.equal(Date.parse(res.body.expiresAt) - clock().getTime(), OTP.ttlMs);
    });
});

describe("institutional domain", () => {
    for (const email of ["meera@gmail.com", "meera@cs.iiitkottayam.ac.in", "meera@iiitkottayam.ac.in.evil.com"]) {
        test(`request-code rejects ${email} and sends nothing`, async () => {
            const app = createTestApp();
            const res = await requestCode(app, email);
            assert.equal(res.status, 400);
            assert.equal(res.body.error.code, "INSTITUTIONAL_EMAIL_REQUIRED");
            assert.equal(app.testMailer.sent.length, 0);
        });
    }

    test("login with another domain is refused without revealing accounts", async () => {
        const res = await request(createTestApp()).post("/api/auth/login").send({ email: "someone@gmail.com", password: "whatever123" });
        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, "INSTITUTIONAL_EMAIL_REQUIRED");
    });
});

describe("the old unverified registration is gone", () => {
    test("a registration without a proof is rejected and creates nothing", async () => {
        const app = createTestApp();
        const res = await request(app).post("/api/auth/register").send({ ...DETAILS, email: EMAIL });
        assert.equal(res.status, 400);
        assert.ok(res.body.error.details.fields.registrationProof);
        assert.equal(await User.countDocuments(), 0);
    });

    test("a made-up proof is rejected", async () => {
        const res = await registerWith(createTestApp(), "A".repeat(43));
        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, "REGISTRATION_PROOF_INVALID");
        assert.equal(await User.countDocuments(), 0);
    });
});

describe("expiry, resend and attempt limits over HTTP", () => {
    test("an expired code is rejected (fake clock, 5 minutes)", async () => {
        const clock = createFakeClock();
        const app = createTestApp({ clock });
        await requestCode(app);
        clock.advance(OTP.ttlMs);
        const res = await verifyCode(app, app.testMailer.latestCode(EMAIL));
        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, "OTP_EXPIRED");
    });

    test("an expired proof is rejected (10 minutes)", async () => {
        const clock = createFakeClock();
        const app = createTestApp({ clock });
        const proof = await obtainRegistrationProof(app, EMAIL);
        clock.advance(OTP.proofTtlMs);
        const res = await registerWith(app, proof);
        assert.equal(res.body.error.code, "REGISTRATION_PROOF_INVALID");
    });

    test("resend cooldown, with retryAfterSeconds; the old code stops working", async () => {
        const clock = createFakeClock();
        const app = createTestApp({ clock });
        await requestCode(app);
        const oldCode = app.testMailer.latestCode(EMAIL);
        const early = await requestCode(app);
        assert.equal(early.status, 429);
        assert.equal(early.body.error.code, "OTP_RESEND_COOLDOWN");
        assert.equal(early.body.error.details.retryAfterSeconds, 60);
        clock.advance(OTP.resendCooldownMs);
        assert.equal((await requestCode(app)).status, 202);
        const newCode = app.testMailer.latestCode(EMAIL);
        if (newCode !== oldCode) {
            assert.equal((await verifyCode(app, oldCode)).body.error.code, "OTP_INVALID");
        }
        assert.equal((await verifyCode(app, newCode)).status, 200);
    });

    test("hourly send limit per email address", async () => {
        const clock = createFakeClock();
        const app = createTestApp({ clock });
        for (let i = 0; i < OTP.maxSendsPerWindow; i += 1) {
            assert.equal((await requestCode(app)).status, 202);
            clock.advance(OTP.resendCooldownMs);
        }
        const res = await requestCode(app);
        assert.equal(res.status, 429);
        assert.equal(res.body.error.code, "OTP_SEND_LIMIT");
        assert.ok(res.body.error.details.retryAfterSeconds > 0);
        assert.equal(app.testMailer.sent.length, OTP.maxSendsPerWindow);
    });

    test("five wrong codes, then the right one is refused", async () => {
        const app = createTestApp();
        await requestCode(app);
        const code = app.testMailer.latestCode(EMAIL);
        for (let i = 1; i <= OTP.maxAttempts; i += 1) {
            const res = await verifyCode(app, wrong(code));
            assert.equal(res.body.error.code, "OTP_INVALID");
            assert.equal(res.body.error.details.attemptsRemaining, OTP.maxAttempts - i);
        }
        const res = await verifyCode(app, code);
        assert.equal(res.status, 429);
        assert.equal(res.body.error.code, "OTP_ATTEMPTS_EXCEEDED");
    });

    test("malformed codes are a validation error and do not use an attempt", async () => {
        const app = createTestApp();
        await requestCode(app);
        for (const code of ["12345", "1234567", "abcdef", 123456, { $gt: "" }]) {
            const res = await request(app).post("/api/auth/register/verify-code").send({ email: EMAIL, code });
            assert.equal(res.status, 400);
            assert.equal(res.body.error.code, "VALIDATION_ERROR");
        }
        assert.equal((await EmailChallenge.collection.findOne({ email: EMAIL })).attempts, 0);
    });
});

describe("concurrency over HTTP", () => {
    test("parallel code requests send exactly one email", async () => {
        const app = createTestApp();
        const responses = await Promise.all(Array.from({ length: 8 }, () => requestCode(app)));
        assert.equal(responses.filter((r) => r.status === 202).length, 1);
        assert.equal(app.testMailer.sent.length, 1);
    });

    test("parallel correct verifications issue exactly one proof", async () => {
        const app = createTestApp();
        await requestCode(app);
        const code = app.testMailer.latestCode(EMAIL);
        const responses = await Promise.all(Array.from({ length: 6 }, () => verifyCode(app, code)));
        assert.equal(responses.filter((r) => r.status === 200).length, 1);
    });

    test("parallel registrations with one proof create exactly one account", async () => {
        const app = createTestApp();
        const proof = await obtainRegistrationProof(app, EMAIL);
        const responses = await Promise.all(Array.from({ length: 6 }, (_, i) => registerWith(app, proof, { displayName: `Racer ${i}` })));
        assert.equal(responses.filter((r) => r.status === 201).length, 1);
        assert.equal(await User.countDocuments({ email: EMAIL }), 1);
    });
});

describe("proof misuse", () => {
    test("replaying a used proof fails", async () => {
        const app = createTestApp();
        const proof = await obtainRegistrationProof(app, EMAIL);
        assert.equal((await registerWith(app, proof)).status, 201);
        await User.deleteMany({}); // even with the account gone, the proof stays used
        const replay = await registerWith(app, proof);
        assert.equal(replay.body.error.code, "REGISTRATION_PROOF_INVALID");
        assert.equal(await User.countDocuments(), 0);
    });

    test("a proof for one address cannot register another", async () => {
        const app = createTestApp();
        const proof = await obtainRegistrationProof(app, EMAIL);
        const res = await registerWith(app, proof, { email: "ravi.test@iiitkottayam.ac.in" });
        assert.equal(res.body.error.code, "REGISTRATION_PROOF_INVALID");
        assert.equal((await registerWith(app, proof)).status, 201, "the proof still works for its own address");
    });

    test("the HTTP flow records its challenge under the registration purpose", async () => {
        const app = createTestApp();
        await obtainRegistrationProof(app, EMAIL);
        const doc = await EmailChallenge.collection.findOne({ email: EMAIL });
        assert.equal(doc.purpose, "register");
        // Another purpose finds no verified challenge for this proof (see the
        // service test "bound to email and purpose").
    });
});

describe("account enumeration", () => {
    test("requesting a code for an existing account looks identical and sends no code", async () => {
        const clock = createFakeClock();
        const app = createTestApp({ clock });
        assert.equal((await registerVerified(app, { ...DETAILS, email: EMAIL })).status, 201);
        app.testMailer.clear();
        clock.advance(OTP.resendCooldownMs); // past the cooldown of the registration's own code

        const existing = await requestCode(app, EMAIL);
        const fresh = await requestCode(app, "new.student@iiitkottayam.ac.in");

        assert.equal(existing.status, fresh.status);
        assert.deepEqual(Object.keys(existing.body).sort(), Object.keys(fresh.body).sort());
        assert.equal(existing.body.message, fresh.body.message);
        const [notice] = app.testMailer.messagesTo(EMAIL);
        assert.doesNotMatch(notice.text, /\b\d{6}\b/, "no code for an existing account");
        assert.match(notice.text, /already exists/);
        assert.equal(notice.subject, app.testMailer.messagesTo("new.student@iiitkottayam.ac.in")[0].subject);

        // The cooldown applies identically.
        assert.equal((await requestCode(app, EMAIL)).body.error.code, "OTP_RESEND_COOLDOWN");
        // And no guess can ever verify it.
        assert.equal((await verifyCode(app, "000000")).body.error.code, "OTP_INVALID");
    });
});

describe("email delivery failures", () => {
    test("a failed send gives 503, the code is invalid and an immediate retry works", async () => {
        const mailer = createFakeMailer({
            onSend: () => {
                throw Object.assign(new Error("SMTP down"), { code: "ECONNECTION" });
            }
        });
        const app = createTestApp({ mailer });
        const failed = await requestCode(app);
        assert.equal(failed.status, 503);
        assert.equal(failed.body.error.code, "EMAIL_DELIVERY_FAILED");
        const lostCode = mailer.latestCode(EMAIL);
        assert.equal((await verifyCode(app, lostCode)).body.error.code, "OTP_INVALID");

        mailer.onSend = undefined;
        const retry = await requestCode(app);
        assert.equal(retry.status, 202, "cooldown released");
        assert.equal((await verifyCode(app, mailer.latestCode(EMAIL))).status, 200);
    });

    test("a hanging SMTP server fails within the send cap instead of hanging the request", async () => {
        const mailer = createFakeMailer({ onSend: () => new Promise(() => {}) });
        const app = createTestApp({ mailer, mailSendTimeoutMs: 100 });
        const started = Date.now();
        const res = await requestCode(app);
        assert.equal(res.status, 503);
        assert.equal(res.body.error.code, "EMAIL_DELIVERY_FAILED");
        assert.ok(Date.now() - started < 5000);
    });

    test("a delayed failure of an old send does not invalidate a newer code or its cooldown", async () => {
        const clock = createFakeClock();
        let failFirst;
        const firstFailure = new Promise((resolve) => {
            failFirst = resolve;
        });
        const mailer = createFakeMailer();
        mailer.onSend = () => {
            mailer.onSend = undefined; // only the first send is slow
            return firstFailure.then(() => {
                throw Object.assign(new Error("late failure"), { code: "ETIMEDOUT" });
            });
        };
        const app = createTestApp({ mailer, clock });

        const slow = requestCode(app).then((res) => res); // first send (supertest is lazy: .then starts it)
        await new Promise((r) => setTimeout(r, 100));
        clock.advance(OTP.resendCooldownMs);
        assert.equal((await requestCode(app)).status, 202); // newer challenge
        const newCode = mailer.latestCode(EMAIL);

        failFirst(); // the old send now fails
        assert.equal((await slow).status, 503);

        assert.equal((await requestCode(app)).body.error.code, "OTP_RESEND_COOLDOWN", "newer cooldown intact");
        assert.equal((await verifyCode(app, newCode)).status, 200, "newer code still valid");
    });

    test("without a mailer (no SMTP) the API answers 503 EMAIL_UNAVAILABLE", async () => {
        const app = createTestApp({ mailer: null });
        const res = await requestCode(app);
        assert.equal(res.status, 503);
        assert.equal(res.body.error.code, "EMAIL_UNAVAILABLE");
    });
});

describe("unverified and non-institutional accounts are refused", () => {
    async function insertUser(fields) {
        const bcrypt = require("bcryptjs");
        const passwordHash = await bcrypt.hash(DETAILS.password, 4);
        return User.create({ displayName: "Legacy", passwordHash, ...fields });
    }

    test("an unverified institutional account cannot sign in", async () => {
        await insertUser({ email: EMAIL }); // created before verification existed
        const res = await request(createTestApp()).post("/api/auth/login").send({ email: EMAIL, password: DETAILS.password });
        assert.equal(res.status, 401);
        assert.deepEqual(res.body, { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } });
        assert.equal(getSessionSetCookie(res), undefined);
    });

    test("a previously issued session of an unverified account is refused everywhere", async () => {
        const user = await insertUser({ email: EMAIL });
        const oldToken = jwt.sign({ sub: String(user._id) }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: 3600 });
        const app = createTestApp();
        for (const path of ["/api/auth/me", "/api/rides", "/api/me/rides"]) {
            const res = await request(app).get(path).set("Cookie", sessionCookieHeader(oldToken));
            assert.equal(res.status, 401, path);
            assert.equal(res.body.error.code, "UNAUTHENTICATED");
        }
    });

    test("a non-institutional account is refused even if marked verified", async () => {
        const user = await insertUser({ email: "legacy@example.com", emailVerifiedAt: new Date() });
        const token = jwt.sign({ sub: String(user._id) }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: 3600 });
        const res = await request(createTestApp()).get("/api/auth/me").set("Cookie", sessionCookieHeader(token));
        assert.equal(res.status, 401);
    });

    test("a demo account is refused when demo mode is off", async () => {
        const user = await insertUser({ email: "asha@demo.campusloop.invalid", isDemo: true, emailVerifiedAt: new Date() });
        const token = jwt.sign({ sub: String(user._id) }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: 3600 });
        const res = await request(createTestApp()).get("/api/auth/me").set("Cookie", sessionCookieHeader(token));
        assert.equal(res.status, 401);
    });
});

describe("codes and proofs are never logged", () => {
    test("no console output during the whole flow contains the code or the proof", async () => {
        const lines = [];
        const original = {};
        for (const level of ["log", "info", "warn", "error", "debug"]) {
            original[level] = console[level];
            console[level] = (...args) => lines.push(args.map(String).join(" "));
        }
        let code;
        let proof;
        try {
            const failing = createFakeMailer({
                onSend: () => {
                    throw Object.assign(new Error("boom"), { code: "ECONNECTION" });
                }
            });
            const app = createTestApp({ mailer: failing });
            await requestCode(app); // failure path logs
            code = failing.latestCode(EMAIL);
            failing.onSend = undefined;
            await requestCode(app);
            const second = failing.latestCode(EMAIL);
            const verified = await verifyCode(app, second);
            proof = verified.body.registrationProof;
            await registerWith(app, proof);
            await registerWith(app, proof); // replay error path
            code = [code, second];
        } finally {
            Object.assign(console, original);
        }
        const all = lines.join("\n");
        for (const secret of [...code, proof]) assert.equal(all.includes(secret), false, "secret found in logs");
        assert.ok(lines.some((l) => l.includes("EMAIL_DELIVERY_FAILED")), "the failure itself is logged (code only)");
    });
});
