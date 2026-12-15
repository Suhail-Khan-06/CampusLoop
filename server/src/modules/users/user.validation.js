// Pure validation and normalisation for registration input.
// No database access and no side effects, so it is easy to unit test.

const HttpError = require("../../utils/HttpError");
const {
    DISPLAY_NAME_MIN,
    DISPLAY_NAME_MAX,
    EMAIL_MAX,
    CONTACT_MAX,
    PASSWORD_MIN_CHARS,
    PASSWORD_MAX_BYTES,
    EMAIL_PATTERN,
    REGISTRATION_FIELDS
} = require("./user.constants");

function isPlainObject(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function validateDisplayName(raw) {
    if (raw === undefined || raw === null) return { error: "Display name is required." };
    if (typeof raw !== "string") return { error: "Display name must be a string." };
    const value = raw.trim();
    if (value.length === 0) return { error: "Display name is required." };
    if (value.length < DISPLAY_NAME_MIN || value.length > DISPLAY_NAME_MAX) {
        return { error: `Display name must be ${DISPLAY_NAME_MIN}–${DISPLAY_NAME_MAX} characters.` };
    }
    return { value };
}

function normalizeEmail(raw) {
    return raw.trim().toLowerCase();
}

function validateEmail(raw) {
    if (raw === undefined || raw === null) return { error: "Email is required." };
    if (typeof raw !== "string") return { error: "Email must be a string." };
    const value = normalizeEmail(raw);
    if (value.length === 0) return { error: "Email is required." };
    if (value.length > EMAIL_MAX) return { error: `Email must be at most ${EMAIL_MAX} characters.` };
    if (!EMAIL_PATTERN.test(value)) return { error: "Email address is not in a valid format." };
    return { value };
}

function validatePassword(raw) {
    if (raw === undefined || raw === null || raw === "") return { error: "Password is required." };
    if (typeof raw !== "string") return { error: "Password must be a string." };
    // Never trim or alter a password: spaces are legitimate characters.
    // Count characters as code points so an emoji counts as one character.
    if ([...raw].length < PASSWORD_MIN_CHARS) {
        return { error: `Password must be at least ${PASSWORD_MIN_CHARS} characters.` };
    }
    if (Buffer.byteLength(raw, "utf8") > PASSWORD_MAX_BYTES) {
        return { error: `Password must be at most ${PASSWORD_MAX_BYTES} bytes (non-English characters can use 2–4 bytes each).` };
    }
    return { value: raw };
}

function validateContact(raw) {
    if (raw === undefined || raw === null) return { value: undefined };
    if (typeof raw !== "string") return { error: "Contact must be a string." };
    const value = raw.trim();
    if (value.length === 0) return { value: undefined };
    if (value.length > CONTACT_MAX) return { error: `Contact must be at most ${CONTACT_MAX} characters.` };
    return { value };
}

const FIELD_VALIDATORS = {
    displayName: validateDisplayName,
    email: validateEmail,
    password: validatePassword,
    contact: validateContact
};

/**
 * Validates and normalises a registration request body.
 *
 * @returns {{ ok: true, value: object } | { ok: false, errors: Record<string, string> }}
 *   `value` contains only allowlisted fields; `contact` is omitted when empty.
 */
function validateRegistrationInput(input) {
    if (!isPlainObject(input)) {
        return { ok: false, errors: { body: "Request body must be a JSON object." } };
    }

    // Collected in a Map and converted with Object.fromEntries so that a key
    // such as "__proto__" becomes an ordinary property. Assigning
    // errors["__proto__"] on a plain object would silently change its
    // prototype instead of recording the error.
    const errors = new Map();

    // Allowlist: reject anything a client should not set (passwordHash,
    // scheduleVersion, _id, role, __proto__, ...).
    for (const key of Object.keys(input)) {
        if (!REGISTRATION_FIELDS.includes(key)) {
            errors.set(key, "Unknown field.");
        }
    }

    const value = {};
    for (const field of REGISTRATION_FIELDS) {
        const result = FIELD_VALIDATORS[field](input[field]);
        if (result.error) {
            errors.set(field, result.error);
        } else if (result.value !== undefined) {
            value[field] = result.value;
        }
    }

    if (errors.size > 0) {
        return { ok: false, errors: Object.fromEntries(errors) };
    }
    return { ok: true, value };
}

/**
 * Same as validateRegistrationInput, but throws an HttpError following the
 * API error contract. Intended for route handlers.
 */
function assertValidRegistrationInput(input) {
    const result = validateRegistrationInput(input);
    if (!result.ok) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid registration data.", {
            fields: result.errors
        });
    }
    return result.value;
}

module.exports = {
    validateRegistrationInput,
    assertValidRegistrationInput,
    normalizeEmail
};
