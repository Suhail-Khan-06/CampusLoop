const HttpError = require("../utils/HttpError");

function notFound(req, res, next) {
    next(new HttpError(404, "NOT_FOUND", `Route ${req.method} ${req.originalUrl} not found.`));
}

module.exports = notFound;
