const HttpError = require("../../utils/HttpError");
const { User } = require("../users/user.model");
const { SESSION_COOKIE_NAME } = require("./auth.cookies");
const { verifySessionToken } = require("./auth.tokens");

const { isInstitutionalEmail } = require("./auth.config");

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;

/**
 * Only verified institutional accounts may use the API, so sessions issued to
 * unverified or non-institutional accounts (including earlier ones) are
 * refused. Demo accounts are accepted only while demo mode is running.
 */
function isAllowedAccount(user, config) {
    if (user.isDemo) return config.demoMode === true;
    return Boolean(user.emailVerifiedAt) && isInstitutionalEmail(user.email);
}

/**
 * Middleware factory: only lets requests through that carry a valid session
 * cookie for an existing user. Sets `req.user` (a User document, without
 * passwordHash) for the route handlers.
 */
function createRequireAuth(config) {
    return async function requireAuth(req, res, next) {
        const token = req.cookies?.[SESSION_COOKIE_NAME];
        if (!token) {
            throw new HttpError(401, "UNAUTHENTICATED", "Authentication required.");
        }

        let payload;
        try {
            payload = verifySessionToken(token, config.jwtSecret);
        } catch (error) {
            // Only token problems become 401. A configuration error (bad
            // JWT_SECRET) is a server fault and stays a 500.
            if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError" || error.name === "NotBeforeError") {
                throw new HttpError(401, "UNAUTHENTICATED", "Session is invalid or has expired.");
            }
            throw error;
        }

        if (typeof payload.sub !== "string" || !OBJECT_ID_PATTERN.test(payload.sub)) {
            throw new HttpError(401, "UNAUTHENTICATED", "Session is invalid or has expired.");
        }

        const user = await User.findById(payload.sub);
        if (!user || !isAllowedAccount(user, config)) {
            throw new HttpError(401, "UNAUTHENTICATED", "Session is invalid or has expired.");
        }

        req.user = user;
        next();
    };
}

module.exports = { createRequireAuth, isAllowedAccount };
