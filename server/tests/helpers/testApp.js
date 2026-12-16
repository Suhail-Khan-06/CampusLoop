const { createApp } = require("../../src/app");
const { SESSION_COOKIE_NAME } = require("../../src/modules/auth/auth.cookies");
const { createFakeMailer } = require("./fakeMailer");

// Test-only values. Never used outside tests.
const TEST_JWT_SECRET = "test-only-jwt-secret-0123456789-ABCDEFGHIJKLMNOPQRSTUV";
const TEST_OTP_SECRET = "test-only-otp-secret-9876543210-zyxwvutsrqponmlkjihgf";
const TEST_ORIGIN = "http://localhost:5173";

const RELAXED_LIMITS = Object.freeze({
    login: { limit: 1000 },
    register: { limit: 1000 },
    requestCode: { limit: 100000 },
    verifyCode: { limit: 100000 }
});

/**
 * The real app with test configuration, IP rate limits raised out of the way
 * and a fake (recording) mailer, available as `app.testMailer`.
 */
function createTestApp(overrides = {}) {
    const mailer = overrides.mailer ?? createFakeMailer();
    const app = createApp({
        jwtSecret: TEST_JWT_SECRET,
        otpSecret: TEST_OTP_SECRET,
        clientOrigins: [TEST_ORIGIN],
        cookieSecure: false,
        mailer,
        ...overrides,
        rateLimit: { ...RELAXED_LIMITS, ...overrides.rateLimit }
    });
    app.testMailer = mailer;
    return app;
}

/** Returns the raw Set-Cookie string for the session cookie, or undefined. */
function getSessionSetCookie(res) {
    const cookies = res.headers["set-cookie"] || [];
    return cookies.find((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`));
}

/** Extracts the JWT value from a Set-Cookie header. */
function getSessionToken(res) {
    const cookie = getSessionSetCookie(res);
    if (!cookie) return undefined;
    return decodeURIComponent(cookie.split(";")[0].slice(SESSION_COOKIE_NAME.length + 1));
}

function sessionCookieHeader(token) {
    return `${SESSION_COOKIE_NAME}=${token}`;
}

module.exports = {
    TEST_JWT_SECRET,
    TEST_OTP_SECRET,
    TEST_ORIGIN,
    SESSION_COOKIE_NAME,
    createTestApp,
    getSessionSetCookie,
    getSessionToken,
    sessionCookieHeader
};
