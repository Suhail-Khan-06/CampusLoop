const HttpError = require("../utils/HttpError");

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function mediaType(contentTypeHeader) {
    return (contentTypeHeader || "").split(";")[0].trim().toLowerCase();
}

/**
 * CSRF / request-shape guard for state-changing requests (POST, PUT, PATCH, DELETE).
 *
 * 1. Origin: when the browser sends an Origin header it must be one of the
 *    allowed client origins (default: the Vite dev server) or the API's own
 *    origin. Requests without Origin (curl, server-to-server) are allowed
 *    unless the browser marks them as cross-site via Sec-Fetch-Site.
 * 2. Content type: must be application/json. A cross-site HTML form cannot
 *    send JSON, and a cross-site fetch() with JSON needs a CORS preflight,
 *    which this API never approves (there is no CORS middleware).
 *
 * Together with SameSite=Lax cookies this blocks cross-site request forgery.
 * Safe methods (GET, HEAD, OPTIONS) are not affected.
 */
function createRequestGuard({ clientOrigins }) {
    const allowed = new Set(clientOrigins);

    return function requestGuard(req, res, next) {
        if (!UNSAFE_METHODS.has(req.method)) return next();

        const origin = req.get("origin");
        if (origin !== undefined) {
            const ownOrigin = `${req.protocol}://${req.get("host")}`;
            if (!allowed.has(origin) && origin !== ownOrigin) {
                return next(new HttpError(403, "FORBIDDEN_ORIGIN", "Requests from this origin are not allowed."));
            }
        } else if (req.get("sec-fetch-site") === "cross-site") {
            return next(new HttpError(403, "FORBIDDEN_ORIGIN", "Cross-site requests are not allowed."));
        }

        if (mediaType(req.get("content-type")) !== "application/json") {
            return next(new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Requests that change data must use Content-Type: application/json."));
        }

        next();
    };
}

module.exports = { createRequestGuard };
