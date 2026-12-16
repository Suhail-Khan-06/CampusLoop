const { rateLimit } = require("express-rate-limit");
const HttpError = require("../utils/HttpError");

const DEFAULT_LIMITS = Object.freeze({
    // Failed logins per IP per 15 minutes (successful logins are not counted).
    login: { windowMs: 15 * 60 * 1000, limit: 10 },
    // Registration attempts per IP per hour.
    register: { windowMs: 60 * 60 * 1000, limit: 10 },
    // Verification-code emails requested per IP per 15 minutes.
    requestCode: { windowMs: 15 * 60 * 1000, limit: 10 },
    // Code verification attempts per IP per 15 minutes (all attempts count).
    verifyCode: { windowMs: 15 * 60 * 1000, limit: 30 }
});
// Per-email limits are separate and stored in the database (emailChallenge).

function buildLimiter({ windowMs, limit }, extra = {}) {
    return rateLimit({
        windowMs,
        limit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        // In-memory store: no extra infrastructure, but counts reset when the
        // server restarts and are not shared between multiple processes.
        handler: (req, res, next) => {
            next(new HttpError(429, "RATE_LIMITED", "Too many attempts. Please wait and try again."));
        },
        ...extra
    });
}

/**
 * Creates fresh limiters (each with its own memory store). Limits can be
 * overridden, e.g. raised in tests that are not about rate limiting.
 */
function createAuthRateLimiters(overrides = {}) {
    return {
        login: buildLimiter({ ...DEFAULT_LIMITS.login, ...overrides.login }, { skipSuccessfulRequests: true }),
        register: buildLimiter({ ...DEFAULT_LIMITS.register, ...overrides.register }),
        requestCode: buildLimiter({ ...DEFAULT_LIMITS.requestCode, ...overrides.requestCode }),
        verifyCode: buildLimiter({ ...DEFAULT_LIMITS.verifyCode, ...overrides.verifyCode })
    };
}

module.exports = { DEFAULT_LIMITS, createAuthRateLimiters };
