// Unit tests for token, cookie and login-input helpers. No database.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const {
    assertValidJwtSecret,
    signSessionToken,
    verifySessionToken,
    SESSION_DURATION_SECONDS
} = require("../../src/modules/auth/auth.tokens");
const { sessionCookieOptions } = require("../../src/modules/auth/auth.cookies");
const { assertValidLoginInput } = require("../../src/modules/auth/auth.validation");
const HttpError = require("../../src/utils/HttpError");

const SECRET = crypto.randomBytes(48).toString("base64url");
const USER_ID = "64b7f0c2a1b2c3d4e5f60718";

describe("assertValidJwtSecret", () => {
    test("accepts a random 48-byte secret", () => {
        assert.doesNotThrow(() => assertValidJwtSecret(SECRET));
    });

    for (const [label, secret] of [
        ["missing", undefined],
        ["empty", ""],
        ["too short", "abcDEF123!".repeat(3)],
        ["the .env.example placeholder", "<generate-a-random-secret>".padEnd(40, "x")],
        ["a change-me value", "changeme-changeme-changeme-changeme-1"],
        ["low variety", "a".repeat(64)]
    ]) {
        test(`rejects ${label}`, () => {
            assert.throws(() => assertValidJwtSecret(secret));
        });
    }

    test("signing and verifying refuse to work with a weak secret", () => {
        assert.throws(() => signSessionToken(USER_ID, "short"));
        assert.throws(() => verifySessionToken("a.b.c", undefined));
    });
});

describe("session tokens", () => {
    test("round-trip: HS256, subject is the user id, 24h expiry", () => {
        const token = signSessionToken(USER_ID, SECRET);
        const { header, payload } = jwt.decode(token, { complete: true });

        assert.equal(header.alg, "HS256");
        assert.equal(payload.sub, USER_ID);
        assert.equal(payload.exp - payload.iat, SESSION_DURATION_SECONDS);
        assert.equal(SESSION_DURATION_SECONDS, 86400);
        assert.equal(verifySessionToken(token, SECRET).sub, USER_ID);
    });

    test("rejects tokens signed with another algorithm", () => {
        const hs512 = jwt.sign({ sub: USER_ID }, SECRET, { algorithm: "HS512" });
        assert.throws(() => verifySessionToken(hs512, SECRET), { name: "JsonWebTokenError" });
    });

    test("rejects expired tokens", () => {
        const now = Math.floor(Date.now() / 1000);
        const expired = jwt.sign({ sub: USER_ID, exp: now - 1 }, SECRET, { algorithm: "HS256" });
        assert.throws(() => verifySessionToken(expired, SECRET), { name: "TokenExpiredError" });
    });

    test("rejects a tampered payload", () => {
        const [h, , s] = signSessionToken(USER_ID, SECRET).split(".");
        const forgedPayload = Buffer.from(JSON.stringify({ sub: "000000000000000000000000" })).toString("base64url");
        assert.throws(() => verifySessionToken(`${h}.${forgedPayload}.${s}`, SECRET), { name: "JsonWebTokenError" });
    });
});

describe("sessionCookieOptions", () => {
    test("httpOnly, SameSite=Lax, Path=/, Secure follows configuration", () => {
        assert.deepEqual(sessionCookieOptions({ cookieSecure: false }), {
            httpOnly: true,
            sameSite: "lax",
            path: "/",
            secure: false
        });
        assert.equal(sessionCookieOptions({ cookieSecure: true }).secure, true);
    });
});

describe("assertValidLoginInput", () => {
    test("normalises email and leaves the password untouched", () => {
        assert.deepEqual(assertValidLoginInput({ email: "  A@B.Co ", password: "  pass word  " }), {
            email: "a@b.co",
            password: "  pass word  "
        });
    });

    for (const [label, body] of [
        ["non-object", "email=a"],
        ["array", []],
        ["missing password", { email: "a@b.co" }],
        ["empty email", { email: "", password: "x" }],
        ["non-string password", { email: "a@b.co", password: 12345678 }],
        ["unknown field", { email: "a@b.co", password: "x", remember: true }],
        ["__proto__ key", JSON.parse('{"email":"a@b.co","password":"x","__proto__":{"admin":true}}')]
    ]) {
        test(`rejects ${label} with 400 VALIDATION_ERROR`, () => {
            assert.throws(
                () => assertValidLoginInput(body),
                (error) => error instanceof HttpError && error.statusCode === 400 && error.code === "VALIDATION_ERROR"
            );
        });
    }
});
