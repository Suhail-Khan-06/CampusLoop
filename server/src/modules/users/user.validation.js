// Pure validation and normalisation for user input (registration and profile
// updates). No database access and no side effects, so it is easy to unit test.

const HttpError = require("../../utils/HttpError");
const isPlainObject = require("../../utils/isPlainObject");
const {
    DISPLAY_NAME_MIN,
    DISPLAY_NAME_MAX,
    EMAIL_MAX,
    CONTACT_MAX,
    PASSWORD_MIN_CHARS,
    PASSWORD_MAX_BYTES,
    EMAIL_PATTERN,
    REGISTRATION_FIELDS,
    PROFILE_UPDATE_FIELDS
} = require("./user.constants");

// Characters that are invisible or change how surrounding text is displayed:
// C0 controls (incl. newline, tab, NUL), DEL, C1 controls, and Unicode
// bidirectional marks/overrides/isolates (e.g. U+202E, which can make
// "abc‮txt.exe" display as "abcexe.txt"). Rejected in names and contact.
const UNSAFE_TEXT_PATTERN = /[\u0000-\u001F\u007F-\u009F‎‏‪-‮⁦-⁩]/;

function validateDisplayName(raw) {
    if (raw === undefined || raw === null) return { error: "Display name is required." };
    if (typeof raw !== "string") return { error: "Display name must be a string." };
    const value = raw.trim();
    if (value.length === 0) return { error: "Display name is required." };
    if (value.length < DISPLAY_NAME_MIN || value.length > DISPLAY_NAME_MAX) {
        return { error: `Display name must be ${DISPLAY_NAME_MIN}–${DISPLAY_NAME_MAX} characters.` };
    }
    if (UNSAFE_TEXT_PATTERN.test(value)) {
        return { error: "Display name contains control or invisible formatting characters." };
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

/** True when a password is longer than bcrypt can use (bcrypt ignores bytes after 72). */
function exceedsPasswordByteLimit(password) {
    return Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES;
}

function validatePassword(raw) {
    if (raw === undefined || raw === null || raw === "") return { error: "Password is required." };
    if (typeof raw !== "string") return { error: "Password must be a string." };
    // Never trim or alter a password: spaces are legitimate characters.
    // Count characters as code points so an emoji counts as one character.
    if ([...raw].length < PASSWORD_MIN_CHARS) {
        return { error: `Password must be at least ${PASSWORD_MIN_CHARS} characters.` };
    }
    if (exceedsPasswordByteLimit(raw)) {
        return { error: `Password must be at most ${PASSWORD_MAX_BYTES} bytes (non-English characters can use 2–4 bytes each).` };
    }
    return { value: raw };
}

/** Returns { value: undefined } when contact is absent or blank, meaning "no contact". */
function validateContact(raw) {
    if (raw === undefined || raw === null) return { value: undefined };
    if (typeof raw !== "string") return { error: "Contact must be a string." };
    const value = raw.trim();
    if (value.length === 0) return { value: undefined };
    if (value.length > CONTACT_MAX) return { error: `Contact must be at most ${CONTACT_MAX} characters.` };
    if (UNSAFE_TEXT_PATTERN.test(value)) {
        return { error: "Contact contains control or invisible formatting characters." };
    }
    return { value };
}

const FIELD_VALIDATORS = {
    displayName: validateDisplayName,
    email: validateEmail,
    password: validatePassword,
    contact: validateContact
};

// Errors are collected in a Map and converted with Object.fromEntries so that a
// key such as "__proto__" becomes an ordinary property. Assigning
// errors["__proto__"] on a plain object would silently change its prototype
// instead of recording the error.
function rejectUnknownFields(input, allowed, errors) {
    for (const key of Object.keys(input)) {
        if (!allowed.includes(key)) {
            errors.set(key, "Unknown field.");
        }
    }
}

const NOT_AN_OBJECT = { ok: false, errors: { body: "Request body must be a JSON object." } };

/**
 * Validates and normalises a registration request body.
 *
 * @returns {{ ok: true, value: object } | { ok: false, errors: Record<string, string> }}
 *   `value` contains only allowlisted fields; `contact` is omitted when empty.
 */
function validateRegistrationInput(input) {
    if (!isPlainObject(input)) return NOT_AN_OBJECT;

    const errors = new Map();
    // Allowlist: reject anything a client should not set (passwordHash,
    // scheduleVersion, _id, role, __proto__, ...).
    rejectUnknownFields(input, REGISTRATION_FIELDS, errors);

    const value = {};
    for (const field of REGISTRATION_FIELDS) {
        const result = FIELD_VALIDATORS[field](input[field]);
        if (result.error) {
            errors.set(field, result.error);
        } else if (result.value !== undefined) {
            value[field] = result.value;
        }
    }

    if (errors.size > 0) return { ok: false, errors: Object.fromEntries(errors) };
    return { ok: true, value };
}

/**
 * Validates a profile update (PATCH /api/users/me). Only displayName and
 * contact may change; email, password, IDs and internal fields are rejected.
 *
 * @returns {{ ok: true, value: { set: object, unset: string[] } } | { ok: false, errors: Record<string, string> }}
 *   `contact: null` or a blank string means "remove my contact" (`unset`).
 */
function validateProfileUpdateInput(input) {
    if (!isPlainObject(input)) return NOT_AN_OBJECT;

    const errors = new Map();
    rejectUnknownFields(input, PROFILE_UPDATE_FIELDS, errors);

    const provided = PROFILE_UPDATE_FIELDS.filter((field) => Object.hasOwn(input, field));
    if (provided.length === 0 && errors.size === 0) {
        errors.set("body", `Provide at least one of: ${PROFILE_UPDATE_FIELDS.join(", ")}.`);
    }

    const set = {};
    const unset = [];
    for (const field of provided) {
        const result = FIELD_VALIDATORS[field](input[field]);
        if (result.error) {
            errors.set(field, result.error);
        } else if (result.value === undefined) {
            unset.push(field); // only reachable for contact
        } else {
            set[field] = result.value;
        }
    }

    if (errors.size > 0) return { ok: false, errors: Object.fromEntries(errors) };
    return { ok: true, value: { set, unset } };
}

function throwIfInvalid(result, message) {
    if (!result.ok) {
        throw new HttpError(400, "VALIDATION_ERROR", message, { fields: result.errors });
    }
    return result.value;
}

/** Like validateRegistrationInput, but throws HttpError 400 VALIDATION_ERROR. */
function assertValidRegistrationInput(input) {
    return throwIfInvalid(validateRegistrationInput(input), "Invalid registration data.");
}

/** Like validateProfileUpdateInput, but throws HttpError 400 VALIDATION_ERROR. */
function assertValidProfileUpdateInput(input) {
    return throwIfInvalid(validateProfileUpdateInput(input), "Invalid profile update.");
}

module.exports = {
    validateRegistrationInput,
    assertValidRegistrationInput,
    validateProfileUpdateInput,
    assertValidProfileUpdateInput,
    normalizeEmail,
    exceedsPasswordByteLimit
};
