const { SESSION_DURATION_SECONDS } = require("./auth.tokens");

const SESSION_COOKIE_NAME = "campusloop_session";

/**
 * The single source of cookie attributes. Setting and clearing use the same
 * options; a browser only deletes a cookie whose name, path and domain match.
 */
function sessionCookieOptions(config) {
    return {
        httpOnly: true, // not readable from JavaScript, which limits XSS token theft
        sameSite: "lax", // not sent on cross-site POSTs (CSRF defence)
        path: "/",
        secure: Boolean(config.cookieSecure) // HTTPS only in production
    };
}

function setSessionCookie(res, token, config) {
    res.cookie(SESSION_COOKIE_NAME, token, {
        ...sessionCookieOptions(config),
        maxAge: SESSION_DURATION_SECONDS * 1000
    });
}

/**
 * Removes the cookie from the browser. This does NOT revoke the JWT itself:
 * a copy of the token obtained elsewhere stays valid until it expires
 * (24 hours). Server-side revocation is out of scope for P0.
 */
function clearSessionCookie(res, config) {
    res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions(config));
}

module.exports = { SESSION_COOKIE_NAME, sessionCookieOptions, setSessionCookie, clearSessionCookie };
