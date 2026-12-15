// Predefined locations, explicit aliases and custom-location normalisation.
//
// Matching is EXACT after normalisation (Unicode NFKC, trim, collapse
// whitespace, lowercase). There is deliberately no fuzzy matching: "Kochi"
// and "Cochin International Airport" are different places, and a typo is a
// different custom location rather than a guess.

const { UNSAFE_TEXT_PATTERN } = require("../../utils/unsafeText");

const CAMPUS_ID = "iiit-kottayam";
const OTHER_ID = "other";
const CUSTOM_NAME_MIN = 2;
const CUSTOM_NAME_MAX = 80;

const PREDEFINED_LOCATIONS = Object.freeze([
    {
        id: CAMPUS_ID,
        name: "IIIT Kottayam",
        aliases: ["iiitk", "iiit k", "iiit-k", "iiit valavoor", "indian institute of information technology kottayam"]
    },
    { id: "pala", name: "Pala", aliases: ["palai", "pala town"] },
    { id: "kottayam-town", name: "Kottayam Town", aliases: ["kottayam", "kottayam city", "ktym"] },
    {
        id: "kottayam-railway-station",
        name: "Kottayam Railway Station",
        aliases: ["kottayam station", "kottayam rs", "kottayam railway", "ktym railway station"]
    },
    {
        id: "ettumanoor-railway-station",
        name: "Ettumanoor Railway Station",
        aliases: ["ettumanoor station", "ettumanoor rs", "ettumanur railway station"]
    },
    { id: "kochi", name: "Kochi", aliases: ["kochi city", "cochin", "cochin city"] },
    {
        id: "cochin-airport",
        name: "Cochin International Airport",
        aliases: ["cochin airport", "kochi airport", "kochi international airport", "cial", "cok", "nedumbassery airport"]
    },
    {
        id: "ernakulam-junction",
        name: "Ernakulam Junction",
        aliases: ["ernakulam jn", "ernakulam south", "ers", "ernakulam junction railway station"]
    }
].map((location) => Object.freeze({ ...location, aliases: Object.freeze(location.aliases) })));

// Shown by the UI next to free-text fields.
const GUIDANCE = Object.freeze({
    customLocation:
        "Enter a place name only. Do not include phone numbers, email addresses or other personal contact details — this name is visible to every student.",
    publicNotes:
        "Public notes are visible to every student. Do not include phone numbers, email addresses or other personal contact details; members see contact details privately."
});

function normalizeLocationText(raw) {
    return raw.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

// normalised text → predefined location. Built once; a collision between two
// locations is a programming error and stops the server at startup.
const LOOKUP = new Map();
for (const location of PREDEFINED_LOCATIONS) {
    for (const text of [location.id, location.name, ...location.aliases]) {
        const key = normalizeLocationText(text);
        const existing = LOOKUP.get(key);
        if (existing && existing !== location) {
            throw new Error(`Location alias "${text}" is used by both ${existing.id} and ${location.id}.`);
        }
        LOOKUP.set(key, location);
    }
}

/**
 * Turns user text into a stored location { key, name, isCustom }.
 * @returns {{ value: object } | { error: string }}
 */
function resolveLocation(raw) {
    if (raw === undefined || raw === null) return { error: "Location is required." };
    if (typeof raw !== "string") return { error: "Location must be a string." };

    const normalized = normalizeLocationText(raw);
    if (normalized.length === 0) return { error: "Location is required." };

    const predefined = LOOKUP.get(normalized);
    if (predefined) {
        return { value: { key: predefined.id, name: predefined.name, isCustom: false } };
    }

    if (normalized === OTHER_ID) {
        return { error: 'Enter the place name instead of "Other".' };
    }

    const displayName = raw.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (displayName.length < CUSTOM_NAME_MIN || displayName.length > CUSTOM_NAME_MAX) {
        return { error: `Custom location must be ${CUSTOM_NAME_MIN}–${CUSTOM_NAME_MAX} characters.` };
    }
    if (UNSAFE_TEXT_PATTERN.test(displayName)) {
        return { error: "Location contains control or invisible formatting characters." };
    }
    return { value: { key: `custom:${normalized}`, name: displayName, isCustom: true } };
}

/**
 * Route rules: origin and destination differ, and one end is IIIT Kottayam.
 * @returns {Record<string,string>} field errors (empty when valid)
 */
function validateRoute(origin, destination) {
    const errors = {};
    if (origin.key === destination.key) {
        errors.destination = "Origin and destination must be different.";
    } else if (origin.key !== CAMPUS_ID && destination.key !== CAMPUS_ID) {
        errors.route = "One end of the ride must be IIIT Kottayam.";
    }
    return errors;
}

/** Payload for GET /api/locations. */
function listLocations() {
    return {
        campusLocationId: CAMPUS_ID,
        locations: [
            ...PREDEFINED_LOCATIONS.map(({ id, name, aliases }) => ({ id, name, aliases: [...aliases], requiresCustomName: false })),
            { id: OTHER_ID, name: "Other", aliases: [], requiresCustomName: true }
        ],
        guidance: { ...GUIDANCE }
    };
}

module.exports = {
    CAMPUS_ID,
    PREDEFINED_LOCATIONS,
    GUIDANCE,
    normalizeLocationText,
    resolveLocation,
    validateRoute,
    listLocations
};
