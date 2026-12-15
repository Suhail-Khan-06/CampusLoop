const HttpError = require("../utils/HttpError");

const INTERNAL_MESSAGE = "An unexpected error occurred.";

function sendError(res, statusCode, code, message, details) {
    const error = { code, message };
    if (details !== undefined) {
        error.details = details;
    }
    res.status(statusCode).json({ error });
}

// Express recognises error handlers by their four parameters, so all four must stay.
function errorHandler(err, req, res, next) {
    if (res.headersSent) {
        return next(err);
    }

    // Errors we created on purpose: safe to show as-is.
    if (err instanceof HttpError) {
        return sendError(res, err.statusCode, err.code, err.message, err.details);
    }

    // Errors raised by express.json() (body-parser).
    if (err.type === "entity.parse.failed") {
        return sendError(res, 400, "INVALID_JSON", "Request body is not valid JSON.");
    }
    if (err.type === "entity.too.large") {
        return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
    }

    // Anything else is a bug or an infrastructure failure. Log it in full on the
    // server, but never send its message, stack or details to the client.
    console.error(err);
    return sendError(res, 500, "INTERNAL_ERROR", INTERNAL_MESSAGE);
}

module.exports = errorHandler;
