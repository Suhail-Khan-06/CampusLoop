// Strict validation for ride creation bodies and search queries.
// Unknown fields are rejected; errors use the standard VALIDATION_ERROR contract.

const HttpError = require("../../utils/HttpError");
const isPlainObject = require("../../utils/isPlainObject");
const { UNSAFE_MULTILINE_TEXT_PATTERN, looksLikeContactInfo } = require("../../utils/unsafeText");
const { resolveLocation, validateRoute } = require("../locations/locations");
const { parseOffsetDateTime, restorePlusInOffset } = require("./ride.time");
const { checkDepartureWindow } = require("./ride.domain");
const C = require("./ride.constants");

const TIME_FORMAT_HINT = "Use an ISO 8601 date-time with an explicit offset, e.g. 2026-12-20T09:30:00+05:30 (IST).";

function integerInRange(raw, min, max, label) {
    if (raw === undefined || raw === null) return { error: `${label} is required.` };
    if (typeof raw !== "number" || !Number.isInteger(raw)) return { error: `${label} must be a whole number.` };
    if (raw < min || raw > max) return { error: `${label} must be between ${min} and ${max}.` };
    return { value: raw };
}

function multilineText(raw, { label, min = 0, max, required }) {
    if (raw === undefined || raw === null) {
        return required ? { error: `${label} is required.` } : { value: undefined };
    }
    if (typeof raw !== "string") return { error: `${label} must be a string.` };
    const value = raw.replace(/\r\n?/g, "\n").trim();
    if (value.length === 0) return required ? { error: `${label} is required.` } : { value: undefined };
    if (value.length < min || value.length > max) {
        return { error: min > 0 ? `${label} must be ${min}–${max} characters.` : `${label} must be at most ${max} characters.` };
    }
    if (UNSAFE_MULTILINE_TEXT_PATTERN.test(value)) {
        return { error: `${label} contains control or invisible formatting characters.` };
    }
    return { value };
}

function departure(raw, now) {
    if (raw === undefined || raw === null || raw === "") return { error: "Departure time is required." };
    const date = parseOffsetDateTime(raw);
    if (!date) return { error: `Departure time is not a valid date-time. ${TIME_FORMAT_HINT}` };
    const windowError = checkDepartureWindow(date, now);
    return windowError ? { error: windowError } : { value: date };
}

function rejectUnknown(input, allowed, errors) {
    for (const key of Object.keys(input)) {
        if (!allowed.includes(key)) errors.set(key, "Unknown field.");
    }
}

function throwIfErrors(errors, message) {
    if (errors.size > 0) {
        throw new HttpError(400, "VALIDATION_ERROR", message, { fields: Object.fromEntries(errors) });
    }
}

/**
 * Validates a POST /api/rides body against `now`.
 * @returns {{ value: object, warnings: string[] }}
 */
function validateCreateRideInput(input, now) {
    if (!isPlainObject(input)) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid ride data.", {
            fields: { body: "Request body must be a JSON object." }
        });
    }

    const errors = new Map(); // Map: "__proto__" stays an ordinary key
    rejectUnknown(input, C.CREATE_FIELDS, errors);

    const results = {
        origin: resolveLocation(input.origin),
        destination: resolveLocation(input.destination),
        departureTime: departure(input.departureTime, now),
        durationMinutes: integerInRange(input.durationMinutes, C.DURATION_MIN_MINUTES, C.DURATION_MAX_MINUTES, "Duration (minutes)"),
        capacity: integerInRange(input.capacity, C.CAPACITY_MIN, C.CAPACITY_MAX, "Capacity"),
        pickupInstructions: multilineText(input.pickupInstructions, {
            label: "Pickup instructions",
            min: C.PICKUP_MIN,
            max: C.PICKUP_MAX,
            required: true
        }),
        notes: multilineText(input.notes, { label: "Notes", max: C.NOTES_MAX, required: false }),
        estimatedFare:
            input.estimatedFare === undefined || input.estimatedFare === null
                ? { value: undefined }
                : integerInRange(input.estimatedFare, C.FARE_MIN, C.FARE_MAX, "Estimated fare (₹)")
    };

    const value = {};
    for (const [field, result] of Object.entries(results)) {
        if (result.error) errors.set(field, result.error);
        else if (result.value !== undefined) value[field] = result.value;
    }

    if (!errors.has("origin") && !errors.has("destination")) {
        for (const [field, message] of Object.entries(validateRoute(value.origin, value.destination))) {
            errors.set(field, message);
        }
    }

    throwIfErrors(errors, "Invalid ride data.");

    value.arrivalTime = new Date(value.departureTime.getTime() + value.durationMinutes * C.MINUTE_MS);

    // Non-blocking: these texts are public, so nudge users away from posting contact details.
    const warnings = [];
    if (looksLikeContactInfo(value.notes)) {
        warnings.push("Your public notes look like they contain contact details. Everyone can see notes; members see contact details privately.");
    }
    for (const field of ["origin", "destination"]) {
        if (value[field].isCustom && looksLikeContactInfo(value[field].name)) {
            warnings.push(`The custom ${field} looks like it contains contact details. Location names are public.`);
        }
    }

    return { value, warnings };
}

/**
 * Validates GET /api/rides query parameters.
 * No route parameters → browse mode. origin + destination + preferredTime → search mode.
 * @returns {{ mode: "browse" } | { mode: "search", origin, destination, preferredTime: Date, flexibilityMinutes: number }}
 */
function validateRideQuery(query) {
    const errors = new Map();
    rejectUnknown(query, C.SEARCH_FIELDS, errors);

    for (const [key, raw] of Object.entries(query)) {
        if (C.SEARCH_FIELDS.includes(key) && typeof raw !== "string") {
            errors.set(key, "Must be a single value.");
        }
    }

    const searching = ["origin", "destination", "preferredTime", "flexibility"].some((key) => Object.hasOwn(query, key));
    if (!searching) {
        throwIfErrors(errors, "Invalid ride query.");
        return { mode: "browse" };
    }

    const result = { mode: "search" };

    for (const field of ["origin", "destination"]) {
        if (errors.has(field)) continue;
        const resolved = resolveLocation(query[field]);
        if (resolved.error) errors.set(field, resolved.error);
        else result[field] = resolved.value;
    }
    if (result.origin && result.destination) {
        for (const [field, message] of Object.entries(validateRoute(result.origin, result.destination))) {
            errors.set(field, message);
        }
    }

    if (!errors.has("preferredTime")) {
        if (query.preferredTime === undefined || query.preferredTime === "") {
            errors.set("preferredTime", "Preferred departure time is required for a search.");
        } else {
            const preferred = parseOffsetDateTime(restorePlusInOffset(query.preferredTime));
            if (!preferred) errors.set("preferredTime", `Preferred time is not a valid date-time. ${TIME_FORMAT_HINT}`);
            else result.preferredTime = preferred;
        }
    }

    if (!errors.has("flexibility")) {
        if (query.flexibility === undefined) {
            result.flexibilityMinutes = C.DEFAULT_FLEXIBILITY;
        } else {
            const minutes = Number(query.flexibility);
            if (!/^\d+$/.test(query.flexibility) || !C.FLEXIBILITY_OPTIONS.includes(minutes)) {
                errors.set("flexibility", `Flexibility must be one of ${C.FLEXIBILITY_OPTIONS.join(", ")} minutes.`);
            } else {
                result.flexibilityMinutes = minutes;
            }
        }
    }

    throwIfErrors(errors, "Invalid ride query.");
    return result;
}

function requireObjectBody(input, message) {
    if (!isPlainObject(input)) {
        throw new HttpError(400, "VALIDATION_ERROR", message, { fields: { body: "Request body must be a JSON object." } });
    }
}

/**
 * POST /api/rides/:id/join body: exactly { "acknowledgeCoordinationOnly": true }.
 * The student confirms that joining is a coordination commitment with other
 * students, not a guaranteed taxi reservation.
 */
function validateJoinInput(input) {
    requireObjectBody(input, "Invalid join request.");
    const errors = new Map();
    rejectUnknown(input, C.JOIN_FIELDS, errors);
    if (input.acknowledgeCoordinationOnly !== true) {
        errors.set(
            "acknowledgeCoordinationOnly",
            "You must acknowledge that joining is a coordination commitment, not a guaranteed taxi reservation."
        );
    }
    throwIfErrors(errors, "Invalid join request.");
}

/** POST /api/rides/:id/leave body: { "reason": string } (required, 1–300 characters after trimming). */
function validateWithdrawalInput(input) {
    requireObjectBody(input, "Invalid withdrawal request.");
    const errors = new Map();
    rejectUnknown(input, C.LEAVE_FIELDS, errors);
    const reason = multilineText(input.reason, { label: "Reason", min: 1, max: C.WITHDRAWAL_REASON_MAX, required: true });
    if (reason.error) errors.set("reason", reason.error);
    throwIfErrors(errors, "Invalid withdrawal request.");
    return { reason: reason.value };
}

/** GET /api/me/rides query: optional view=upcoming|past (default upcoming). */
function validateMyRidesQuery(query) {
    const errors = new Map();
    rejectUnknown(query, ["view"], errors);
    let view = "upcoming";
    if (query.view !== undefined) {
        if (typeof query.view !== "string" || !C.MY_RIDES_VIEWS.includes(query.view)) {
            errors.set("view", `View must be one of ${C.MY_RIDES_VIEWS.join(", ")}.`);
        } else {
            view = query.view;
        }
    }
    throwIfErrors(errors, "Invalid query.");
    return { view };
}

module.exports = {
    validateCreateRideInput,
    validateRideQuery,
    validateJoinInput,
    validateWithdrawalInput,
    validateMyRidesQuery
};
