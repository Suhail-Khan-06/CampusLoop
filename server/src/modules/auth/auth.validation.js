const HttpError = require("../../utils/HttpError");
const isPlainObject = require("../../utils/isPlainObject");
const { normalizeEmail } = require("../users/user.validation");

const LOGIN_FIELDS = Object.freeze(["email", "password"]);

/**
 * Checks the shape of a login request: an object with exactly `email` and
 * `password`, both non-empty strings. Anything else is a 400 VALIDATION_ERROR.
 *
 * Deliberately does NOT check email format or password length here: a
 * well-formed request with wrong credentials must get the same generic 401
 * as any other wrong credentials, so attackers learn nothing from the error.
 */
function assertValidLoginInput(input) {
    if (!isPlainObject(input)) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid login data.", {
            fields: { body: "Request body must be a JSON object." }
        });
    }

    const errors = new Map(); // Map: see user.validation.js (__proto__ safety)
    for (const key of Object.keys(input)) {
        if (!LOGIN_FIELDS.includes(key)) errors.set(key, "Unknown field.");
    }
    for (const field of LOGIN_FIELDS) {
        const value = input[field];
        if (value === undefined || value === null || value === "") {
            errors.set(field, `${field === "email" ? "Email" : "Password"} is required.`);
        } else if (typeof value !== "string") {
            errors.set(field, `${field === "email" ? "Email" : "Password"} must be a string.`);
        }
    }
    if (errors.size > 0) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid login data.", {
            fields: Object.fromEntries(errors)
        });
    }

    // Never trim or alter the password.
    return { email: normalizeEmail(input.email), password: input.password };
}

module.exports = { assertValidLoginInput };
