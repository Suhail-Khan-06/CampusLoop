/**
 * An error that is safe to show to API clients.
 *
 * @example throw new HttpError(409, "RIDE_FULL", "This ride has no seats left.");
 */
class HttpError extends Error {
    /**
     * @param {number} statusCode HTTP status, e.g. 404
     * @param {string} code Machine-readable code, e.g. "NOT_FOUND"
     * @param {string} message Human-readable message for the client
     * @param {object} [details] Optional extra information, e.g. field errors
     */
    constructor(statusCode, code, message, details) {
        super(message);
        this.name = "HttpError";
        this.statusCode = statusCode;
        this.code = code;
        if (details !== undefined) {
            this.details = details;
        }
    }
}

module.exports = HttpError;
